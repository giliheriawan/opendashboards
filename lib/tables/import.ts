import "server-only";

import { parse } from "csv-parse/sync";
import ExcelJS from "exceljs";
import type { Client } from "pg";
import yauzl from "yauzl";
import { z } from "zod";
import { HttpError } from "@/lib/http";
import { describeTable, createSchemas, ident, qualified, writableFields } from "./postgres";

const maxRows = 5000;
const maxColumns = 48;
const maxArchive = 24 * 1024 * 1024;
export const maxUpload = 4 * 1024 * 1024;
const cellSize = 8192;
export const importTypes = ["text", "bigint", "numeric", "boolean", "date"] as const;
const identifier = z.string().min(1).refine(s => !s.includes("\0") && Buffer.byteLength(s) <= 63);
export const mappingSchema = z.object({
  table: z.object({ schema: identifier, name: identifier }),
  mode: z.enum(["create", "append", "upsert"]),
  key: z.string().optional(),
  columns: z.array(z.object({ index: z.number().int().min(0).max(maxColumns - 1), name: identifier, type: z.enum(importTypes).optional() })).min(1).max(maxColumns),
});

async function checkArchive(bytes: Buffer) {
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) return reject(error);
      let size = 0;
      const names = new Set<string>();
      const fail = (error: Error) => { zip.close(); reject(error); };
      zip.on("error", fail);
      zip.on("end", resolve);
      zip.on("entry", (entry: yauzl.Entry) => {
        size += entry.uncompressedSize;
        if (size > maxArchive || names.size > 500 || names.has(entry.fileName) || (entry.generalPurposeBitFlag & 1)) {
          return fail(new Error("Unsupported or oversized Excel archive"));
        }
        names.add(entry.fileName);
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) return fail(error ?? new Error("Cannot read worksheet archive"));
          stream.on("error", fail);
          stream.on("end", () => zip.readEntry());
          stream.resume();
        });
      });
      zip.readEntry();
    });
  });
}

export async function readImportFile(file: File, sheet?: string) {
  if (file.size > maxUpload) throw new HttpError(413, "The file exceeds 4 MB.");
  try {
    let raw: (string | null)[][] = [];
    let sheets: string[] = [];
    const bytes = await file.arrayBuffer();
    if (/\.csv$/i.test(file.name)) {
      raw = parse(Buffer.from(bytes), { bom: true, skip_empty_lines: true, max_record_size: 65536 });
    } else if (/\.xlsx$/i.test(file.name)) {
      await checkArchive(Buffer.from(bytes));
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(bytes);
      sheets = book.worksheets.map(s => s.name);
      const selected = sheet ? book.getWorksheet(sheet) : book.worksheets[0];
      if (!selected) throw new HttpError(400, "Choose a worksheet.");
      if (selected.rowCount > maxRows + 1 || selected.columnCount > maxColumns) {
        throw new HttpError(400, "Use at most 5,000 data rows and 48 columns.");
      }
      selected.eachRow(row => {
        raw.push(Array.from({ length: selected.columnCount }, (_, i) => {
          const cell = row.getCell(i + 1);
          if (cell.type === ExcelJS.ValueType.Formula) throw new HttpError(400, "Excel formulas must be pasted as values before importing.");
          return cell.value instanceof Date ? cell.value.toISOString() : cell.value == null ? null : cell.text;
        }));
      });
    } else throw new HttpError(400, "Choose a CSV or .xlsx file.");
    const [header, ...rows] = raw;
    if (!header?.length || !rows.length) throw new HttpError(400, "Include a header and at least one data row.");
    if (rows.length > maxRows || header.length > maxColumns || rows.some(row => row.length > header.length)) {
      throw new HttpError(400, "Use at most 5,000 data rows and 48 columns, with a header for every column.");
    }
    if (raw.some(row => row.some(cell => cell != null && (cell.length > cellSize || cell.includes("\0"))))) {
      throw new HttpError(400, "A cell contains unsupported text or exceeds 8,192 characters.");
    }
    const headers = header.map((cell, i) => cell?.trim() || `Column ${i + 1}`);
    return { headers, rows, sheets, sheet: sheet ?? sheets[0] };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "The file could not be read. Check the file format, row lengths and worksheet contents.");
  }
}

type FileData = Awaited<ReturnType<typeof readImportFile>>;
type Mapping = z.infer<typeof mappingSchema>;

export async function importRows(client: Client, file: FileData, mapping: Mapping, commit: boolean, managed: boolean) {
  const { columns, table, mode } = mapping;
  const names = columns.map(c => c.name);
  if (new Set(names).size !== columns.length || new Set(columns.map(c => c.index)).size !== columns.length ||
      columns.some(c => c.index >= file.headers.length)) throw new HttpError(400, "Map each file and destination column at most once.");

  const target = qualified(table);
  const existing = mode === "create" ? null : await describeTable(client, table);
  if (mode === "create") {
    if (managed && table.schema !== "imports" || !(await createSchemas(client)).includes(table.schema)) {
      throw new HttpError(403, "The writer cannot create a table in that schema.");
    }
    if (columns.some(c => !c.type)) throw new HttpError(400, "Select a type for every new column.");
    const conflict = await client.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname=$2", [table.schema, table.name]);
    if (conflict.rowCount) throw new HttpError(409, "That table name already exists.");
  } else if (existing) {
    if (!existing.base || !existing.insert || (mode === "upsert" && !existing.update)) throw new HttpError(403, "The writer lacks the required table permissions.");
    writableFields(existing.columns, Object.fromEntries(names.map(n => [n, ""])));
    const missing = existing.columns.find(c => c.required && !names.includes(c.name));
    if (missing) throw new HttpError(400, `Map required column ${missing.name}.`);
  }
  const key = existing?.keys.find(k => k.name === mapping.key);
  const updates = names.filter(name => !key?.columns.includes(name));
  if (mode === "upsert" && (!key || key.columns.some(name => !names.includes(name)) || !updates.length)) {
    throw new HttpError(400, "Select a key, map every key column, and map at least one column to update.");
  }

  const errors: { row: number; column: string; message: string }[] = [];
  const seen = new Set<string>();
  const records = file.rows.map((row, i) => {
    const record: Record<string, string | null> = Object.create(null);
    for (const { index, name, type } of columns) {
      let value = row[index] ?? null;
      const targetType = mode === "create" ? type : existing?.columns.find(c => c.name === name)?.type;
      if (value === "" && targetType !== "text" && !targetType?.startsWith("character")) value = null;
      if (targetType === "date" && value && /^\d{4}-\d\d-\d\dT/.test(value)) value = value.slice(0, 10);
      if ((key?.columns.includes(name) && (value == null || !value.trim())) ||
          (value == null && existing?.columns.find(c => c.name === name)?.required)) {
        if (errors.length < 100) errors.push({ row: i + 2, column: name, message: "A value is required." });
      }
      record[name] = value;
    }
    if (mode === "upsert" && key) {
      const signature = JSON.stringify(key.columns.map(c => record[c]));
      if (seen.has(signature) && errors.length < 100) errors.push({ row: i + 2, column: key.columns.join(", "), message: "Duplicate key in this file." });
      seen.add(signature);
    }
    return record;
  });

  // Validate casts with PostgreSQL in chunks. On errors retry individual values
  // using savepoints so the preview can point to the source row and column.
  const fields = columns.map(c => ({
    name: c.name, type: mode === "create" ? c.type! : existing!.columns.find(x => x.name === c.name)!.type,
  }));
  if (!commit && !errors.length) {
    for (const field of fields) {
      // The type is either from SELECT format_type or the fixed import type list.
      const values = records.map(record => record[field.name]);
      await client.query("SAVEPOINT import_cast");
      try {
        await client.query(`SELECT count((v::${field.type})::text) FROM unnest($1::text[]) input(v)`, [values]);
      } catch {
        await client.query("ROLLBACK TO SAVEPOINT import_cast");
        const suspect = `SELECT (v::${field.type})::text FROM unnest($1::text[]) input(v)`;
        for (let i = 0; i < values.length && errors.length < 20; i++) {
          await client.query("SAVEPOINT import_value");
          try { await client.query(suspect, [[values[i]]]); }
          catch {
            await client.query("ROLLBACK TO SAVEPOINT import_value");
            errors.push({ row: i + 2, column: field.name, message: `Invalid ${field.type} value.` });
          }
          await client.query("RELEASE SAVEPOINT import_value");
        }
      }
      await client.query("RELEASE SAVEPOINT import_cast");
      if (errors.length >= 20) break;
    }
  }
  if (!commit && mode === "upsert" && key && !errors.length) {
    const keyFields = key.columns.map(name => `typed.${ident(name)}`).join(", ");
    const duplicates = await client.query<{ row: number }>(`
      SELECT ((array_agg(input.source_row ORDER BY input.source_row))[2] + 1)::int AS row
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS input(doc,source_row)
      CROSS JOIN LATERAL jsonb_populate_record(NULL::${target}, input.doc) AS typed
      GROUP BY ${keyFields} HAVING count(*) > 1 LIMIT 20`, [JSON.stringify(records)]);
    errors.push(...duplicates.rows.map(({ row }) => ({ row, column: key.columns.join(", "), message: "Duplicate key in this file." })));
  }
  if (!commit) return { rows: records.length, preview: records.slice(0, 8), errors };
  if (errors.length) throw new HttpError(400, "Resolve the import errors in the preview.");
  if (mode === "create") {
    let id = "id";
    while (names.includes(id)) id = "_" + id;
    await client.query(`CREATE TABLE ${target} (${ident(id)} bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ${fields.map(c => `${ident(c.name)} ${c.type}`).join(", ")})`);
  }
  const selected = names.map(ident).join(", ");
  const conflict = mode === "upsert" && key
    ? ` ON CONFLICT (${key.columns.map(ident)}) DO UPDATE SET ${updates.map(name => `${ident(name)}=excluded.${ident(name)}`).join(", ")}`
    : "";
  const result = await client.query(`INSERT INTO ${target} (${selected})
    SELECT ${selected} FROM jsonb_populate_recordset(NULL::${target}, $1::jsonb) WHERE true${conflict}`, [JSON.stringify(records)]);
  return { rows: result.rowCount, preview: [], errors: [] };
}
