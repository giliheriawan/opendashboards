type Env = Record<string, string | undefined>;

export function isSelfHosted(env: Env = process.env): boolean {
  return env.OPENDASHBOARDS_SELF_HOSTED === "1";
}

export function selfHostedProblems(env: Env): string[] {
  const problems: string[] = [];
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is required");
  if (!env.OWNER_EMAIL || !/^[^\s@]+@[^\s@]+$/.test(env.OWNER_EMAIL)) problems.push("OWNER_EMAIL must be an email address");
  if ((env.OWNER_PASSWORD?.length ?? 0) < 16 || (env.OWNER_PASSWORD?.length ?? 0) > 512) problems.push("OWNER_PASSWORD must be 16–512 characters");
  for (const key of ["SESSION_SECRET", "DATA_ENCRYPTION_KEY"]) {
    if (!/^[a-f\d]{64}$/i.test(env[key] ?? "")) problems.push(`${key} must be 32 bytes in hex (openssl rand -hex 32)`);
  }
  if (env.SESSION_SECRET === env.DATA_ENCRYPTION_KEY) problems.push("Use different session and data encryption keys");
  const origin = parseHttpUrl(env.APP_ORIGIN);
  if (!origin || origin.origin !== env.APP_ORIGIN) problems.push("APP_ORIGIN must be the browser-facing HTTP(S) origin without a path or trailing slash");
  if (origin?.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) {
    problems.push("Use HTTPS outside localhost so the browser can run Build chat");
  }
  const llm = parseHttpUrl(env.LLM_BASE_URL);
  if (!llm || llm.search || llm.hash) problems.push("LLM_BASE_URL must be an OpenAI-compatible HTTP(S) base URL");
  if (!env.LLM_MODEL?.trim()) problems.push("LLM_MODEL is required");
  return problems;
}

function parseHttpUrl(value: string | undefined): URL | null {
  try {
    const url = new URL(value ?? "");
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}
