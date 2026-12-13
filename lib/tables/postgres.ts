import "server-only";

import type { Client } from "pg";
import { HttpError } from "@/lib/http";

export type TableRef = { schema: string; name: string };
export type Column = { name: string; type: string };
type Key = { name: string; columns: string[]; primary: boolean };

export const ident = (name: string) => '"' + name.replaceAll('"', '""') + '"';
export const qualified = (ref: TableRef) => `${ident(ref.schema)}.${ident(ref.name)}`;
const userSchema = "n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'";

export async function listTables(client: Client) {
  const { rows } = await client.query<TableRef & { kind: string }>(`
    SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE ${userSchema} AND c.relkind IN ('r','p','v','m','f')
      AND has_schema_privilege(n.oid,'USAGE') AND has_table_privilege(c.oid,'SELECT')
    ORDER BY n.nspname,c.relname`);
  return rows;
}

async function describeTable(client: Client, ref: TableRef) {
  const { rows: [table] } = await client.query<{ oid: number; kind: string }>(`
    SELECT c.oid, c.relkind AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE ${userSchema} AND n.nspname=$1 AND c.relname=$2 AND c.relkind IN ('r','p','v','m','f')
      AND has_schema_privilege(n.oid,'USAGE') AND has_table_privilege(c.oid,'SELECT')`, [ref.schema, ref.name]);
  if (!table) throw new HttpError(404, "Table is unavailable to this role.");
  const { rows: columns } = await client.query<Column>(`
    SELECT attname AS name, format_type(atttypid,atttypmod) AS type
    FROM pg_attribute WHERE attrelid=$1 AND attnum>0 AND NOT attisdropped ORDER BY attnum`, [table.oid]);
  const { rows: keys } = await client.query<Key>(`
    SELECT idx.relname AS name, i.indisprimary AS "primary",
      array_agg(a.attname::text ORDER BY k.ordinality) AS columns
    FROM pg_index i JOIN pg_class idx ON idx.oid=i.indexrelid
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum,ordinality)
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
    WHERE i.indrelid=$1 AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate
      AND i.indpred IS NULL AND i.indexprs IS NULL AND k.ordinality<=i.indnkeyatts
    GROUP BY idx.relname,i.indisprimary HAVING bool_and(a.attgenerated='')
    ORDER BY i.indisprimary DESC, idx.relname`, [table.oid]);
  return { columns, keys };
}

const limit = 50;
export async function tableRows(client: Client, ref: TableRef, page: number) {
  const table = await describeTable(client, ref);
  const fields = table.columns.map(c => `${ident(c.name)}::text AS ${ident(c.name)}`).join(", ");
  const order = table.keys[0]?.columns.map(c => ident(c)).join(", ");
  const { rows } = await client.query<Record<string, string | null>>(
    `SELECT ${fields || "NULL AS empty"} FROM ${qualified(ref)}${order ? ` ORDER BY ${order}` : ""} LIMIT $1 OFFSET $2`,
    [limit + 1, page * limit],
  );
  return { columns: table.columns, rows: rows.slice(0, limit), more: rows.length > limit };
}
