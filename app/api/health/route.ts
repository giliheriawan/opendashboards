import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { isSelfHosted } from "@/config";
import { getDb } from "@/lib/db";

export async function GET() {
  await connection();
  if (!isSelfHosted()) return new Response(null, { status: 404 });
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
