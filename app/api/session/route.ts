import { NextResponse } from "next/server";

import { isSelfHosted } from "@/config";
import { createOwnerSession, OWNER_COOKIE, SESSION_SECONDS } from "@/lib/auth/providers/owner";

export async function POST(request: Request) {
  if (!isSelfHosted()) return new Response(null, { status: 404 });
  const origin = process.env.APP_ORIGIN;
  if (!origin || request.headers.get("origin") !== origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    return new Response("Unsupported content type", { status: 415 });
  }
  const body = await request.text();
  if (body.length > 4096) return new Response("Request too large", { status: 413 });
  const form = new URLSearchParams(body);
  const signingOut = form.get("action") === "sign-out";
  const token = signingOut ? null : await createOwnerSession(form.get("password") ?? "");
  const destination = signingOut ? "/login" : token ? "/apps" : "/login?failed=1";
  const response = NextResponse.redirect(new URL(destination, origin), 303);
  response.cookies.set(OWNER_COOKIE, token ?? "", {
    httpOnly: true,
    secure: origin.startsWith("https:"),
    sameSite: "strict",
    path: "/",
    maxAge: token ? SESSION_SECONDS : 0,
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
