import "server-only";

import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";

import { isSelfHosted } from "@/config";
import { getConnectionService } from "@/lib/connections";
import { getDb } from "@/lib/db";
import { postgresWriters } from "@/lib/db/schema";
import { HttpError } from "@/lib/http";
import { memberOf } from "@/lib/orgs";
import { getSecretBox } from "@/lib/secrets";
import { postgresConfigSchema } from "@/lib/sources/postgres/catalog";
import { withTablePostgres } from "@/lib/sources/postgres/client";

const reportingId = "ab75a059-a068-4c89-beac-629b9e26e62b";

export async function tableAccess(orgId: string, connectionId: string) {
  const member = await memberOf(orgId);
  if (!member) throw new HttpError(404, "Connection not found.");
  const opened = await getConnectionService().open(member.userId, connectionId, "postgres", { orgId });
  const parsed = postgresConfigSchema.safeParse(opened?.config);
  if (!opened || !parsed.success) throw new HttpError(404, "PostgreSQL connection is unavailable.");
  const reader = { ...parsed.data, password: opened.credential };
  const manage = isSelfHosted() && member.role === "admin";
  const managed = isSelfHosted() && process.env.MANAGED_REPORTING === "1" && connectionId === reportingId &&
    reader.host === "postgres" && reader.port === 5432 && reader.database === "reporting" && reader.user === "reporting_reader";
  const [saved] = manage && !managed
    ? await getDb().select().from(postgresWriters).where(eq(postgresWriters.connectionId, connectionId))
    : [];
  const context = { userId: orgId, connectionId, purpose: "postgres-writer-password" };
  const writer = async () => {
    if (!manage) throw new HttpError(403, "Only a workspace admin can write.");
    if (managed) {
      const key = Buffer.from(process.env.DATA_ENCRYPTION_KEY ?? "", "hex");
      const password = createHmac("sha256", key).update("opendashboards/reporting_writer/v1").digest("hex");
      return { ...reader, user: "reporting_writer", password };
    }
    if (!saved) throw new HttpError(403, "Enable writes for this connection first.");
    return { ...reader, user: saved.username, password: await getSecretBox().open(saved.password, context) };
  };
  return {
    reader, writer, managed,
    name: opened.name,
    writable: manage && (managed || !!saved),
    canConfigure: manage && !managed,
    writerName: saved?.username,
    async configure(credentials: { user: string; password: string } | null) {
      if (!manage || managed) throw new HttpError(403, "This writer cannot be changed here.");
      if (!credentials) {
        await getDb().delete(postgresWriters).where(eq(postgresWriters.connectionId, connectionId));
        return;
      }
      if (credentials.user === reader.user) throw new HttpError(400, "Use a different PostgreSQL role for writes.");
      const target = { ...reader, ...credentials };
      await withTablePostgres(target, true, (client) => client.query("SELECT 1"));
      const password = await getSecretBox().seal(credentials.password, context);
      const values = { connectionId, username: credentials.user, password };
      await getDb().insert(postgresWriters).values(values).onConflictDoUpdate({
        target: postgresWriters.connectionId, set: { username: values.username, password },
      });
    },
  };
}

export type TableAccess = Awaited<ReturnType<typeof tableAccess>>;
