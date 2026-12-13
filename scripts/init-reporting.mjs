import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import pg from "pg";

const uid = "self-hosted-owner";
const connectionId = "ab75a059-a068-4c89-beac-629b9e26e62b";
const appId = "17714813-dd07-43d4-b6f5-b56711c8c1e2";
const url = new URL(process.env.DATABASE_URL);
if (url.hostname !== "postgres" || url.pathname !== "/opendashboards" || url.username !== "opendashboards") {
  throw new Error("Managed reporting requires the bundled PostgreSQL service.");
}
const key = Buffer.from(process.env.DATA_ENCRYPTION_KEY ?? "", "hex");
if (key.length !== 32 || !process.env.OWNER_EMAIL) throw new Error("Set DATA_ENCRYPTION_KEY and OWNER_EMAIL before initializing reporting.");
const password = createHmac("sha256", key).update("opendashboards/reporting_reader/v1").digest("hex");
const db = new pg.Client({ connectionString: url.href });
await db.connect();
try {
  await db.query("SELECT pg_advisory_lock(552113904)");
  if (!(await db.query("SELECT 1 FROM pg_roles WHERE rolname='reporting_reader'")).rowCount) {
    await db.query("CREATE ROLE reporting_reader LOGIN");
  }
  await db.query(`ALTER ROLE reporting_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${password}'`);
  await db.query("ALTER ROLE reporting_reader SET default_transaction_read_only = on");
  await db.query("REVOKE CONNECT ON DATABASE opendashboards FROM PUBLIC");
  if (!(await db.query("SELECT 1 FROM pg_database WHERE datname='reporting'")).rowCount) {
    await db.query("CREATE DATABASE reporting");
  }
  await db.query("GRANT CONNECT ON DATABASE reporting TO reporting_reader");
  const writerPassword = createHmac("sha256", key).update("opendashboards/reporting_writer/v1").digest("hex");
  if (!(await db.query("SELECT 1 FROM pg_roles WHERE rolname='reporting_writer'")).rowCount) {
    await db.query("CREATE ROLE reporting_writer LOGIN");
  }
  await db.query(`ALTER ROLE reporting_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${writerPassword}'`);
  await db.query("GRANT CONNECT ON DATABASE reporting TO reporting_writer");

  url.pathname = "/reporting";
  const reporting = new pg.Client({ connectionString: url.href });
  await reporting.connect();
  try {
    await reporting.query("GRANT USAGE ON SCHEMA public TO reporting_reader");
    await reporting.query("GRANT SELECT ON ALL TABLES IN SCHEMA public TO reporting_reader");
    await reporting.query("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO reporting_reader");
    await reporting.query(`
      GRANT USAGE ON SCHEMA public TO reporting_writer;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO reporting_writer;
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO reporting_writer;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO reporting_writer;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO reporting_writer;
      CREATE SCHEMA IF NOT EXISTS imports;
      GRANT USAGE, CREATE ON SCHEMA imports TO reporting_writer;
      GRANT USAGE ON SCHEMA imports TO reporting_reader;
      ALTER DEFAULT PRIVILEGES FOR ROLE reporting_writer IN SCHEMA imports GRANT SELECT ON TABLES TO reporting_reader;
    `);
  } finally {
    await reporting.end();
  }

  await db.query("BEGIN");
  await db.query("INSERT INTO users (id,email) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING", [uid, process.env.OWNER_EMAIL.toLowerCase()]);
  let org = (await db.query("SELECT org_id FROM org_members WHERE user_id=$1 ORDER BY created_at LIMIT 1", [uid])).rows[0]?.org_id;
  if (!org) {
    org = (await db.query("INSERT INTO orgs (name,created_by) VALUES ('Personal workspace',$1) RETURNING id", [uid])).rows[0].id;
    await db.query("INSERT INTO org_members (org_id,user_id,role,added_by) VALUES ($1,$2,'admin',$2)", [org, uid]);
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(["postgres-password", uid, connectionId])));
  const ciphertext = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  const secret = { v: 1, provider: "local-encrypted", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") };
  const config = { type: "postgres", host: "postgres", port: 5432, database: "reporting", user: "reporting_reader", sslMode: "verify-full" };
  await db.query(`INSERT INTO data_connections (id,user_id,org_id,name,type,config,secret,credential_hint,status,last_checked_at)
    VALUES ($1,$2,$3,'Reporting PostgreSQL','postgres',$4,$5,'Managed reporting role','ok',now())
    ON CONFLICT (id) DO UPDATE SET secret=excluded.secret`, [connectionId, uid, org, config, secret]);
  await db.query(`INSERT INTO apps (id,user_id,org_id,name) VALUES ($1,$2,$3,'Reporting')
    ON CONFLICT (id) DO NOTHING`, [appId, uid, org]);
  await db.query(`INSERT INTO app_connections (app_id,connection_id,created_by) VALUES ($1,$2,$3)
    ON CONFLICT DO NOTHING`, [appId, connectionId, uid]);
  await db.query("COMMIT");
} finally {
  await db.end();
}
