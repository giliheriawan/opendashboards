import { z } from "zod";
import { HttpError, readJson, route } from "@/lib/http";
import { withTablePostgres } from "@/lib/sources/postgres/client";
import { tableAccess } from "@/lib/tables/access";
import { importRows, mappingSchema, maxUpload, readImportFile } from "@/lib/tables/import";
import { changeRow, createSchemas, describeTable, listTables, tableRows } from "@/lib/tables/postgres";

type Context = { params: Promise<{ orgId: string; connectionId: string }> };
const ids = z.object({ orgId: z.uuid(), connectionId: z.uuid() });
const tableRef = z.object({ schema: z.string().min(1).max(63), name: z.string().min(1).max(63) });
const row = z.record(z.string().max(63), z.string().max(65536).nullable());
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("writer"), credentials: z.object({ user: z.string().trim().min(1).max(63), password: z.string().max(1024) }).nullable() }),
  z.object({ action: z.literal("row"), table: tableRef, kind: z.enum(["insert","update","delete"]), values: row.optional(), original: row.optional(), key: z.string().optional() }),
]);

async function connection(ctx: Context) {
  const result = ids.safeParse(await ctx.params);
  if (!result.success) throw new HttpError(404, "Connection not found.");
  return tableAccess(result.data.orgId, result.data.connectionId);
}

function json(data: unknown) {
  return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

export const GET = route<Context>(async (request, _user, ctx) => dbErrors(async () => {
  const source = await connection(ctx);
  const search = new URL(request.url).searchParams;
  const input = tableRef.safeParse({ schema: search.get("schema"), name: search.get("table") });
  if (!input.success) {
    const tables = await withTablePostgres(source.reader, false, listTables);
    const schemas = source.writable ? await withTablePostgres(await source.writer(), false, createSchemas, { inspectManagedWriter: source.managed }).catch(() => []) : [];
    return json({
      name: source.name, writable: source.writable, canConfigure: source.canConfigure, writerName: source.writerName,
      tables, schemas: source.managed ? schemas.filter(name => name === "imports") : schemas,
    });
  }
  const at = z.coerce.number().int().min(0).max(9999).safeParse(search.get("page") ?? 0);
  if (!at.success) throw new HttpError(400, "Invalid page number.");
  const table = input.data;
  const data = await withTablePostgres(source.reader, false, client => tableRows(client, table, at.data));
  const permissions = source.writable
    ? await withTablePostgres(await source.writer(), false, client => describeTable(client, table), { inspectManagedWriter: source.managed }).catch(() => null)
    : null;
  return json({
    ...data,
    permissions: permissions?.base ? { insert: permissions.insert, update: permissions.update, delete: permissions.delete } : null,
  });
}));

export const POST = route<Context>(async (request, _user, ctx) => dbErrors(async () => {
  const source = await connection(ctx);
  if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
    const writer = await source.writer();
    const form = await boundedForm(request);
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose a file.");
    const sheet = form.get("sheet");
    const contents = await readImportFile(file, typeof sheet === "string" && sheet ? sheet : undefined);
    const raw = form.get("mapping");
    if (raw === null) return json({
      headers: contents.headers, samples: contents.rows.slice(0, 8),
      rows: contents.rows.length, sheets: contents.sheets, sheet: contents.sheet,
    });
    let input: unknown;
    try { input = JSON.parse(String(raw)); }
    catch { throw new HttpError(400, "Invalid import mapping."); }
    const mapping = mappingSchema.safeParse(input);
    if (!mapping.success) throw new HttpError(400, "Check the destination table and column mapping.");
    const commit = form.get("commit") === "1";
    return json(await withTablePostgres(writer, commit, client => importRows(client, contents, mapping.data, commit, source.managed), { inspectManagedWriter: source.managed }));
  }

  const parsed = action.safeParse(await readJson(request, { maxBytes: 256 * 1024 }));
  if (!parsed.success) throw new HttpError(400, "Invalid table request.");
  const input = parsed.data;
  if (input.action === "writer") await source.configure(input.credentials);
  else await withTablePostgres(await source.writer(), true, client => changeRow(client, input.table, input));
  return json({ ok: true });
}));

async function boundedForm(request: Request) {
  const limit = maxUpload + 128 * 1024;
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Missing upload.");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError(413, "The upload exceeds 4 MB.");
      }
      chunks.push(Uint8Array.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  try { return await new Response(new Blob(chunks), { headers: request.headers }).formData(); }
  catch { throw new HttpError(400, "The upload could not be read."); }
}

async function dbErrors(run: () => Promise<Response>) {
  try { return await run(); }
  catch (error) {
    if (error instanceof HttpError) throw error;
    const code = (error as { code?: string })?.code;
    if (code === "42501") throw new HttpError(403, "PostgreSQL refused this operation. Check the role’s grants.");
    if (code === "23505" || code === "21000" || code === "42P07") throw new HttpError(409, "A unique key or table name conflicts. No changes were committed by this operation.");
    if (code?.startsWith("22") || code?.startsWith("23")) throw new HttpError(400, "PostgreSQL rejected a value or constraint. Check the mapped values.");
    console.error("[tables]", code ?? "unexpected");
    throw new HttpError(502, "The database operation failed. Check the connection and reload before retrying a write.");
  }
}
