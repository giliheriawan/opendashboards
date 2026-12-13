import { z } from "zod";
import { HttpError, route } from "@/lib/http";
import { withTablePostgres } from "@/lib/sources/postgres/client";
import { tableAccess } from "@/lib/tables/access";
import { listTables, tableRows } from "@/lib/tables/postgres";

type Context = { params: Promise<{ orgId: string; connectionId: string }> };
const ids = z.object({ orgId: z.uuid(), connectionId: z.uuid() });
const tableRef = z.object({ schema: z.string().min(1).max(63), name: z.string().min(1).max(63) });

export const GET = route<Context>(async (request, _user, { params }) => {
  const result = ids.safeParse(await params);
  if (!result.success) throw new HttpError(404, "Connection not found.");
  const { orgId, connectionId } = result.data;
  const source = await tableAccess(orgId, connectionId);
  const search = new URL(request.url).searchParams;
  const input = tableRef.safeParse({ schema: search.get("schema"), name: search.get("table") });
  const page = z.coerce.number().int().min(0).max(9999).safeParse(search.get("page") ?? 0);
  if (!page.success) throw new HttpError(400, "Invalid page number.");

  try {
    const body = await withTablePostgres(source.reader, async client => input.success
      ? tableRows(client, input.data, page.data)
      : { name: source.name, tables: await listTables(client) });
    return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, "Could not read tables from PostgreSQL. Check the connection and try again.");
  }
});
