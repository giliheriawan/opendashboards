"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Column, TableRef } from "@/lib/tables/postgres";

type Row = Record<string, string | null>;
type Source = { name: string; tables: (TableRef & { kind: string })[] };
type Table = { columns: Column[]; rows: Row[]; more: boolean };
type View = { ref: TableRef; table: Table; page: number };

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

  useEffect(() => {
    const abort = new AbortController();
    request<Source>(url, { signal: abort.signal }).then(setSource).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [url]);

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

  return <div className="mx-auto grid max-w-7xl gap-5 p-5 md:p-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link className="text-sm text-muted-foreground hover:underline" href={`/w/${orgId}/connections`}>Data Connections</Link>
        <h1 className="mt-2 text-2xl font-semibold">{source?.name ?? "Tables"}</h1>
        {source && <p className="mt-1 text-sm text-muted-foreground">Read only</p>}
      </div>
    </header>
    {error && <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-700">{error}</p>}
    {source && <div className="flex flex-wrap items-end justify-between gap-3">
      <label className={label}>Table or view
        <select className={select} disabled={busy} value={view ? tableKey(view.ref) : ""} onChange={event => {
          const target = source.tables.find(table => tableKey(table) === event.target.value);
          if (target) void run(() => load(target));
        }}>
          <option value="" disabled>{source.tables.length ? "Choose a table or view" : "No readable tables yet"}</option>
          {source.tables.map(ref => <option key={tableKey(ref)} value={tableKey(ref)}>{tableName(ref)}</option>)}
        </select>
      </label>
    </div>}

    {view && <section className="grid gap-2" aria-busy={busy}>
      <div className="overflow-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted"><tr>
            {view.table.columns.map(c => <th scope="col" key={c.name} className="p-2"><div>{c.name}</div><small className="font-normal text-muted-foreground">{c.type}</small></th>)}
          </tr></thead>
          <tbody>{view.table.rows.map((row, index) => (
            <tr key={index} className="border-t">
              {view.table.columns.map(c => <td key={c.name} className="max-w-64 truncate p-2" title={row[c.name] ?? undefined}>
                {row[c.name] ?? <span className="text-muted-foreground">NULL</span>}
              </td>)}
            </tr>
          ))}</tbody>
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
