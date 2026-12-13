import "server-only";

import { getConnectionService } from "@/lib/connections";
import { HttpError } from "@/lib/http";
import { memberOf } from "@/lib/orgs";
import { postgresConfigSchema } from "@/lib/sources/postgres/catalog";

export async function tableAccess(orgId: string, connectionId: string) {
  const member = await memberOf(orgId);
  if (!member) throw new HttpError(404, "Connection not found.");
  const opened = await getConnectionService().open(member.userId, connectionId, "postgres", { orgId });
  const parsed = postgresConfigSchema.safeParse(opened?.config);
  if (!opened || !parsed.success) throw new HttpError(404, "PostgreSQL connection is unavailable.");
  return { name: opened.name, reader: { ...parsed.data, password: opened.credential } };
}
