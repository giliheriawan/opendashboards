// Applies any migrations in db/migrations that haven't run yet. Runs on every
// Vercel build, so a migration must keep the previous deployment working
// (add columns and tables; remove them in a later release).
//
// Uses the direct connection: migrations don't belong on a pooled one.

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

try {
  process.loadEnvFile(".env.local");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
await client.connect();
try {
  await client.query("select pg_advisory_lock(552113903)");
  await migrate(drizzle(client), { migrationsFolder: "db/migrations" });
} finally {
  await client.end();
}
