"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Column, Key, TableRef } from "@/lib/tables/postgres";

type Row = Record<string, string | null>;
type Source = { name: string; writable: boolean; canConfigure: boolean; writerName?: string; tables: (TableRef & { kind: string })[]; schemas: string[] };
type Table = { columns: Column[]; keys: Key[]; rows: Row[]; more: boolean; permissions: Record<"insert" | "update" | "delete", boolean> | null };
type View = { ref: TableRef; table: Table; page: number };
type Send = <T>(body: object | FormData) => Promise<T>;

const tableName = (table: TableRef) => `${table.schema}.${table.name}`;
const tableKey = (table: TableRef) => JSON.stringify([table.schema, table.name]);
const label = "grid gap-1.5 text-sm font-medium";
const select = "min-h-9 rounded-md border bg-background px-2 text-sm";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const result = await fetch(url, { ...init, cache: "no-store" });
  const body = await result.json().catch(() => null);
  if (!result.ok) throw new Error(typeof body?.error === "string" ? body.error : `Request failed (${result.status}).`);
  return body as T;
}

export function TablesPage({ orgId, connectionId }: { orgId: string; connectionId: string }) {
  const url = `/api/tables/${orgId}/${connectionId}`;
  const [source, setSource] = useState<Source>();
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ row?: Row; key?: Key }>();
  const [deleting, setDeleting] = useState<{ row: Row; key: Key }>();
  const [showImport, setShowImport] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    request<Source>(url, { signal: abort.signal }).then(setSource).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [url]);

  const send: Send = body => request(url, body instanceof FormData
    ? { method: "POST", body }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  async function load(ref: TableRef, page = 0) {
    const query = new URLSearchParams({ schema: ref.schema, table: ref.name, page: String(page) });
    setView({ ref, page, table: await request<Table>(`${url}?${query}`) });
  }

  async function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function refresh(ref?: TableRef) {
    const next = await request<Source>(url);
    setSource(next);
    if (ref && next.tables.some(table => tableKey(table) === tableKey(ref))) await load(ref);
  }

  return <div className="mx-auto grid max-w-7xl gap-5 p-5 md:p-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link className="text-sm text-muted-foreground hover:underline" href={`/w/${orgId}/connections`}>Data Connections</Link>
        <h1 className="mt-2 text-2xl font-semibold">{source?.name ?? "Tables"}</h1>
        {source && <p className="mt-1 text-sm text-muted-foreground">{source.writable ? "Writes enabled" : "Read only"}</p>}
      </div>
      {source?.writable && <Button onClick={() => { setShowImport(!showImport); setEdit(undefined); setDeleting(undefined); }} disabled={busy}>Import CSV or Excel</Button>}
    </header>
    {error && <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-700">{error}</p>}
    {source?.canConfigure && <details className="rounded border p-3">
      <summary className="cursor-pointer text-sm font-medium">Write credential</summary>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={e => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        void run(async () => {
          await send({ action: "writer", credentials: { user: data.get("user"), password: data.get("password") } });
          form.reset();
          await refresh(view?.ref);
        });
      }}>
        <label className={label}>Writer role<Input name="user" defaultValue={source.writerName} required maxLength={63} /></label>
        <label className={label}>Password<Input name="password" type="password" autoComplete="new-password" maxLength={1024} /></label>
        <Button type="submit" disabled={busy}>Enable writes</Button>
        {source.writable && <Button variant="outline" type="button" disabled={busy} onClick={() => void run(async () => {
          await send({ action: "writer", credentials: null });
          setShowImport(false); setEdit(undefined); setDeleting(undefined);
          await refresh(view?.ref);
        })}>Disable writes</Button>}
      </form>
      <p className="mt-2 text-sm text-muted-foreground">Use a separate PostgreSQL role on the same database. Its grants control which tables and schemas you can change.</p>
    </details>}

    {source && <div className="flex flex-wrap items-end justify-between gap-3">
      <label className={label}>Table or view
        <select className={select} disabled={busy || showImport} value={view ? tableKey(view.ref) : ""} onChange={event => {
          const target = source.tables.find(table => tableKey(table) === event.target.value);
          if (target) void run(async () => { setEdit(undefined); setDeleting(undefined); await load(target); });
        }}>
          <option value="" disabled>{source.tables.length ? "Choose a table or view" : "No readable tables yet"}</option>
          {source.tables.map(ref => <option key={tableKey(ref)} value={tableKey(ref)}>{tableName(ref)}</option>)}
        </select>
      </label>
      {view?.table.permissions?.insert && !showImport && <Button variant="outline" disabled={busy} onClick={() => { setDeleting(undefined); setEdit({}); }}>Add row</Button>}
    </div>}

    {showImport && source?.writable && <FileImport source={source} view={view} send={send}
      onDone={async ref => { await refresh(ref); }} onClose={() => setShowImport(false)} />}

    {edit && view && !showImport && <RowForm key={edit.row ? JSON.stringify(edit.row) : "new"} table={view.table} row={edit.row} busy={busy}
      cancel={() => setEdit(undefined)} save={values => void run(async () => {
        await send({ action: "row", kind: edit.row ? "update" : "insert", table: view.ref, values, original: edit.row, key: edit.key?.name });
        setEdit(undefined);
        await load(view.ref, view.page);
      })} />}
    {deleting && view && <section role="alertdialog" aria-label="Delete row" className="flex flex-wrap items-center gap-3 rounded-lg border p-4">
      <p className="mr-auto text-sm">Delete this row from {tableName(view.ref)}?</p>
      <Button variant="outline" onClick={() => setDeleting(undefined)}>Cancel</Button>
      <Button variant="destructive" disabled={busy} onClick={() => void run(async () => {
        await send({ action: "row", kind: "delete", table: view.ref, key: deleting.key.name, original: deleting.row });
        setDeleting(undefined); await load(view.ref, view.page);
      })}>Delete row</Button>
    </section>}

    {view && <section className="grid gap-2" aria-busy={busy}>
      <div className="overflow-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted"><tr>
            {view.table.columns.map(c => <th scope="col" key={c.name} className="p-2"><div>{c.name}</div><small className="font-normal text-muted-foreground">{c.type}</small></th>)}
            {view.table.permissions && <th scope="col" className="p-2">Actions</th>}
          </tr></thead>
          <tbody>{view.table.rows.map((row, index) => {
            const key = view.table.keys.find(key => key.columns.every(c => row[c] != null));
            return <tr key={index} className="border-t">
              {view.table.columns.map(c => <td key={c.name} className="max-w-64 truncate p-2" title={row[c.name] ?? undefined}>
                {row[c.name] ?? <span className="text-muted-foreground">NULL</span>}
              </td>)}
              {view.table.permissions && <td className="whitespace-nowrap p-2">
                {key && view.table.permissions.update && <Button size="sm" variant="ghost" disabled={busy || showImport} onClick={() => { setDeleting(undefined); setEdit({ row, key }); }}>Edit</Button>}
                {key && view.table.permissions.delete && <Button size="sm" variant="ghost" disabled={busy || showImport} onClick={() => { setEdit(undefined); setDeleting({ row, key }); }}>Delete</Button>}
              </td>}
            </tr>;
          })}</tbody>
        </table>
        {!view.table.rows.length && <p className="p-3 text-sm text-muted-foreground">No rows on this page.</p>}
      </div>
      <div className="flex items-center justify-end gap-3 text-sm">
        <Button variant="outline" size="sm" disabled={busy || view.page === 0} onClick={() => void run(() => load(view.ref, view.page - 1))}>Previous</Button>
        Page {view.page + 1}
        <Button variant="outline" size="sm" disabled={busy || !view.table.more} onClick={() => void run(() => load(view.ref, view.page + 1))}>Next</Button>
      </div>
    </section>}
  </div>;
}

function RowForm({ table, row, busy, save, cancel }: { table: Table; row?: Row; busy: boolean; save: (values: Row) => void; cancel: () => void }) {
  const fields = table.columns.filter(column => !column.generated);
  const [values, setValues] = useState<Row>({});
  function submit(event: FormEvent) {
    event.preventDefault();
    save(values);
  }
  return <form onSubmit={submit} className="grid gap-3 rounded-lg border p-4">
    <h2 className="font-semibold">{row ? "Edit row" : "Add row"}</h2>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map(c => {
        const value = Object.hasOwn(values, c.name) ? values[c.name] : row?.[c.name];
        return <div key={c.name} className="grid gap-1">
          <label className={label}>{c.name} <Input value={value ?? ""} placeholder={value === null ? "NULL" : !row && !c.required ? "Database default" : c.type}
            onChange={e => setValues(current => ({ ...current, [c.name]: e.target.value }))} /></label>
          <div className="flex gap-2 text-xs">
            <button type="button" className="underline" onClick={() => setValues(current => ({ ...current, [c.name]: null }))}>Set NULL</button>
            <button type="button" className="underline" onClick={() => setValues(current => Object.fromEntries(Object.entries(current).filter(([name]) => name !== c.name)))}>{row ? "Reset" : "Use default"}</button>
          </div>
        </div>;
      })}
    </div>
    <div className="flex gap-2"><Button disabled={busy} type="submit">Save row</Button><Button type="button" variant="outline" onClick={cancel}>Cancel</Button></div>
  </form>;
}

type Upload = { headers: string[]; samples: (string | null)[][]; rows: number; sheets: string[]; sheet?: string };
type Draft = { index: number; name: string; type: string };
type Preview = { rows: number; preview: Row[]; errors: { row: number; column: string; message: string }[] };
const types = ["text", "bigint", "numeric", "boolean", "date"];

const normalize = (text: string) => text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
function suggestType(samples: Upload["samples"], index: number) {
  const values = samples.flatMap(row => row[index] ? [row[index]] : []);
  if (!values.length) return "text";
  if (values.every(s => /^(true|false)$/i.test(s))) return "boolean";
  if (values.every(s => /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(s))) return "date";
  if (values.every(s => /^-?(0|[1-9]\d*)$/.test(s))) return "bigint";
  if (values.every(s => /^-?(0|[1-9]\d*)\.\d+$/.test(s))) return "numeric";
  return "text";
}

function FileImport({ source, view, send, onDone, onClose }: { source: Source; view?: View; send: Send; onDone: (ref: TableRef) => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<File>();
  const [upload, setUpload] = useState<Upload>();
  const [mode, setMode] = useState<"append" | "upsert" | "create">(view?.table.permissions?.insert ? "append" : "create");
  const [schema, setSchema] = useState(source.schemas[0] ?? "");
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [mapping, setMapping] = useState<Draft[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const fields = view?.table.columns.filter(c => !c.generated) ?? [];

  function assign(data: Upload, destination: typeof mode) {
    const used = new Set<string>();
    setMapping(data.headers.map((header, index) => {
      const normalized = normalize(header);
      let name = destination === "create" ? normalized.slice(0, 55) || `column_${index + 1}`
        : fields.find(c => normalize(c.name) === normalized)?.name ?? "";
      if (destination === "create" && used.has(name)) name = `${name}_${index + 1}`;
      else if (used.has(name)) name = "";
      used.add(name);
      return { index, name, type: suggestType(data.samples, index) };
    }));
  }

  async function run(operation: () => Promise<void>) {
    setBusy(true); setFeedback("");
    try { await operation(); } catch (error) { setFeedback((error as Error).message); }
    finally { setBusy(false); }
  }

  function form(file: File, sheet?: string) {
    const data = new FormData();
    data.set("file", file);
    if (sheet) data.set("sheet", sheet);
    return data;
  }

  function inspect(input: File, sheet?: string) {
    setFile(input); setPreview(undefined); setUpload(undefined);
    void run(async () => {
      const data = await send<Upload>(form(input, sheet));
      setUpload(data); assign(data, mode);
      if (!name) setName(normalize(input.name.replace(/\.[^.]+$/, "")).slice(0, 63));
    });
  }

  function apply(commit: boolean) {
    const table = mode === "create" ? { schema, name: name.trim() } : view?.ref;
    if (!file || !table || !upload) return;
    void run(async () => {
      const data = form(file, upload.sheet);
      data.set("mapping", JSON.stringify({ mode, table, key, columns: mapping.filter(c => c.name.trim()).map(c => ({ ...c, name: mode === "create" ? c.name.trim() : c.name })) }));
      if (commit) data.set("commit", "1");
      const result = await send<Preview>(data);
      if (!commit) { setPreview(result); return; }
      setDone(true);
      setFeedback(`${result.rows} rows imported. Open the table to review them once the reader has access.`);
      await onDone(table);
    });
  }

  return <section className="grid gap-4 rounded-lg border p-4" aria-busy={busy}>
    <header className="flex items-center justify-between"><h2 className="font-semibold">Import CSV or Excel</h2><Button variant="outline" disabled={busy} onClick={onClose}>Close</Button></header>
    {feedback && <p role={done ? "status" : "alert"} className="text-sm">{feedback}</p>}
    <fieldset disabled={busy || done} className="grid gap-4">
      <div className="flex flex-wrap gap-3">
        <label className={label}>File<Input type="file" accept=".csv,.xlsx" onChange={e => { const selected = e.target.files?.[0]; if (selected) inspect(selected); }} /></label>
        {!!upload?.sheets.length && <label className={label}>Worksheet<select className={select} value={upload.sheet} onChange={e => file && inspect(file, e.target.value)}>
          {upload.sheets.map(sheet => <option key={sheet}>{sheet}</option>)}</select></label>}
        <label className={label}>Import mode<select className={select} value={mode} onChange={e => {
          const next = e.target.value as typeof mode; setMode(next); setPreview(undefined); if (upload) assign(upload, next);
        }}>
          <option value="append" disabled={!view?.table.permissions?.insert}>Append to {view ? tableName(view.ref) : "selected table"}</option>
          <option value="upsert" disabled={!view?.table.permissions?.insert || !view.table.permissions.update || !view.table.keys.length}>Insert or update</option>
          <option value="create" disabled={!source.schemas.length}>Create a table</option>
        </select></label>
        {mode === "upsert" && <label className={label}>Match by<select className={select} value={key} onChange={e => { setKey(e.target.value); setPreview(undefined); }}>
          <option value="">Choose a key</option>
          {view?.table.keys.filter(k => k.columns.every(name => fields.some(c => c.name === name))).map(k => <option key={k.name} value={k.name}>{k.columns.join(", ")}</option>)}
        </select></label>}
        {mode === "create" && <>
          <label className={label}>Schema<select className={select} value={schema} onChange={e => { setSchema(e.target.value); setPreview(undefined); }}>
            {source.schemas.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className={label}>New table name<Input value={name} maxLength={63} onChange={e => { setName(e.target.value); setPreview(undefined); }} /></label>
        </>}
      </div>
      <p className="text-xs text-muted-foreground">CSV or .xlsx, with a header row. Up to 4 MB, 5,000 rows and 48 columns.</p>
      {upload && <div className="space-y-2">
        <h3 className="font-medium">Column mapping</h3>
        {mapping.map((item, i) => <div key={i} className="grid gap-2 rounded border p-2 sm:grid-cols-3">
          <div className="min-w-0 text-sm"><p className="truncate font-medium">{upload.headers[i]}</p><p className="truncate text-muted-foreground">{upload.samples[0]?.[i] ?? "No sample value"}</p></div>
          {mode === "create"
            ? <Input aria-label={`Destination for ${upload.headers[i]}`} placeholder="Blank to skip" value={item.name} onChange={e => update(i, { name: e.target.value })} />
            : <select className={select} aria-label={`Destination for ${upload.headers[i]}`} value={item.name} onChange={e => update(i, { name: e.target.value })}>
              <option value="">Skip column</option>{fields.map(c => <option key={c.name}>{c.name}</option>)}
            </select>}
          {mode === "create" && <select className={select} aria-label={`Type for ${upload.headers[i]}`} value={item.type} onChange={e => update(i, { type: e.target.value })}>{types.map(t => <option key={t}>{t}</option>)}</select>}
        </div>)}
        <Button type="button" variant="outline" onClick={() => apply(false)}>Validate and preview</Button>
      </div>}
      {preview && <>
        <h3 className="font-medium">{preview.rows} rows to import</h3>
        {!!preview.errors.length ? <ul className="list-inside list-disc text-sm text-red-700">{preview.errors.map((error, i) => <li key={i}>Row {error.row}, {error.column}: {error.message}</li>)}</ul>
          : <div className="overflow-auto rounded border"><table className="text-left text-sm">
            <thead className="bg-muted"><tr>{Object.keys(preview.preview[0] ?? {}).map(c => <th key={c} className="p-2">{c}</th>)}</tr></thead>
            <tbody>{preview.preview.map((row, i) => <tr key={i} className="border-t">{Object.entries(row).map(([c, value]) => <td key={c} className="max-w-56 truncate p-2">{value ?? "NULL"}</td>)}</tr>)}</tbody>
          </table></div>}
        <div><Button type="button" disabled={!!preview.errors.length} onClick={() => apply(true)}>Import {preview.rows} rows</Button></div>
      </>}
    </fieldset>
  </section>;

  function update(index: number, change: Partial<Draft>) {
    setPreview(undefined);
    setMapping(current => current.map((item, i) => i === index ? { ...item, ...change } : item));
  }
}
