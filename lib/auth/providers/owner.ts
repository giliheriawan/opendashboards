import { createHash, timingSafeEqual } from "node:crypto";

import { jwtVerify, SignJWT } from "jose";

import type { AuthProvider } from "../provider";

export const OWNER_COOKIE = "od_owner_session";
export const SESSION_SECONDS = 60 * 60 * 24 * 7;
const ownerId = "self-hosted-owner";

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function signingKey() {
  const secret = process.env.SESSION_SECRET;
  const password = process.env.OWNER_PASSWORD;
  if (!secret || !password) throw new Error("Owner session is not configured");
  // Changing the password invalidates existing sessions.
  return digest(JSON.stringify([secret, password]));
}

export async function createOwnerSession(password: string): Promise<string | null> {
  const expected = process.env.OWNER_PASSWORD;
  if (!expected || !timingSafeEqual(digest(password), digest(expected))) return null;
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("opendashboards")
    .setSubject(ownerId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(signingKey());
}

export const ownerProvider: AuthProvider = {
  async authenticate(headers) {
    const token = headers.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${OWNER_COOKIE}=`))?.slice(OWNER_COOKIE.length + 1);
    if (!token) return { ok: false, reason: "signed_out" };
    const email = process.env.OWNER_EMAIL;
    if (!email) return { ok: false, reason: "unavailable" };
    try {
      await jwtVerify(token, signingKey(), { algorithms: ["HS256"], issuer: "opendashboards", subject: ownerId });
      return { ok: true, user: { id: ownerId, email } };
    } catch {
      return { ok: false, reason: "invalid" };
    }
  },
};
