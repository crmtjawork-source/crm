import "server-only";
import { createHash, randomBytes } from "crypto";
import { after } from "next/server";
import { supabaseAdmin, type Db } from "./supabaseAdmin";

// Public API (/api/v1): authentication, permissions, rate limit and audit for API keys.

export type Level = "none" | "read" | "write";
export type ApiPermissions = {
  leads?: Level;
  // Per object type id; "*" covers every table not listed.
  objects?: Record<string, Level>;
};

export type ApiContext = {
  db: Db;
  orgId: string;
  keyId: string;
  keyName: string;
  permissions: ApiPermissions;
  method: string;
  path: string;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };
export const isLevel = (v: unknown): v is Level => v === "none" || v === "read" || v === "write";

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

// "crm_" + 32 random bytes. Shown once; only the hash is stored.
export function generateKey(): { key: string; prefix: string; hash: string } {
  const key = `crm_${randomBytes(32).toString("base64url")}`;
  return { key, prefix: key.slice(0, 10), hash: hashKey(key) };
}

// Cleans whatever the UI / a caller sent into a valid permissions object.
export function normalizePermissions(input: unknown): ApiPermissions {
  const src = (input ?? {}) as Record<string, unknown>;
  const out: ApiPermissions = { leads: isLevel(src.leads) ? src.leads : "none", objects: {} };
  const objs = src.objects && typeof src.objects === "object" ? (src.objects as Record<string, unknown>) : {};
  for (const [k, v] of Object.entries(objs)) if (isLevel(v) && v !== "none") out.objects![k] = v;
  return out;
}

export function leadsLevel(p: ApiPermissions): Level {
  return p.leads ?? "none";
}

export function objectLevel(p: ApiPermissions, typeId: string): Level {
  return p.objects?.[typeId] ?? p.objects?.["*"] ?? "none";
}

export function requireLevel(have: Level, need: "read" | "write", what: string): void {
  if (RANK[have] < RANK[need]) {
    throw new ApiError(403, "forbidden", `למפתח הזה אין הרשאת ${need === "write" ? "כתיבה" : "קריאה"} ל${what}`);
  }
}

// Best-effort limit per key (each serverless instance counts on its own).
const WINDOW_MS = 60_000;
const LIMIT_PER_WINDOW = 300;
const windows = new Map<string, { start: number; count: number }>();
function checkRate(keyId: string): number | null {
  const now = Date.now();
  const w = windows.get(keyId);
  if (!w || now - w.start >= WINDOW_MS) {
    windows.set(keyId, { start: now, count: 1 });
    return null;
  }
  w.count++;
  return w.count > LIMIT_PER_WINDOW ? Math.ceil((WINDOW_MS - (now - w.start)) / 1000) : null;
}

export async function authenticate(request: Request): Promise<ApiContext> {
  const header = request.headers.get("authorization") ?? "";
  const key = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : (request.headers.get("x-api-key") ?? "").trim();
  if (!key) throw new ApiError(401, "missing_key", "חסר מפתח API (Authorization: Bearer …)");
  const db = supabaseAdmin();
  const { data: row } = await db.from("api_keys").select("*").eq("key_hash", hashKey(key)).maybeSingle();
  if (!row || row.revoked_at) throw new ApiError(401, "invalid_key", "מפתח API לא תקין או שבוטל");
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) throw new ApiError(401, "expired_key", "תוקף המפתח פג");
  const wait = checkRate(row.id);
  if (wait) throw new ApiError(429, "rate_limited", `יותר מדי בקשות — לנסות שוב בעוד ${wait} שניות`);
  // Remember the last use, but not on every request.
  if (!row.last_used_at || Date.now() - new Date(row.last_used_at).getTime() > 60_000) {
    after(async () => {
      await db.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", row.id);
    });
  }
  const url = new URL(request.url);
  return {
    db,
    orgId: row.org_id,
    keyId: row.id,
    keyName: row.name,
    permissions: normalizePermissions(row.permissions),
    method: request.method,
    path: url.pathname,
  };
}

function audit(db: Db, orgId: string | null, keyId: string | null, method: string, path: string, status: number, detail?: string) {
  if (!orgId) return;
  after(async () => {
    await db.from("api_audit").insert({ org_id: orgId, key_id: keyId, method, path, status, detail: detail?.slice(0, 500) ?? null });
  });
}

const JSON_HEADERS = { "Cache-Control": "no-store" };

// Wraps a route: authenticates, turns errors into { error: { code, message } }, and logs writes and failures.
export async function handle(request: Request, fn: (ctx: ApiContext) => Promise<Response | unknown>): Promise<Response> {
  let ctx: ApiContext | null = null;
  try {
    ctx = await authenticate(request);
    const out = await fn(ctx);
    const res = out instanceof Response ? out : Response.json(out, { headers: JSON_HEADERS });
    if (request.method !== "GET") audit(ctx.db, ctx.orgId, ctx.keyId, ctx.method, ctx.path, res.status);
    return res;
  } catch (err) {
    if (err instanceof ApiError) {
      if (ctx) audit(ctx.db, ctx.orgId, ctx.keyId, ctx.method, ctx.path, err.status, err.message);
      return Response.json({ error: { code: err.code, message: err.message } }, { status: err.status, headers: JSON_HEADERS });
    }
    console.error("api v1 failed", err);
    if (ctx) audit(ctx.db, ctx.orgId, ctx.keyId, ctx.method, ctx.path, 500, err instanceof Error ? err.message : "error");
    return Response.json({ error: { code: "server_error", message: "שגיאה בשרת" } }, { status: 500, headers: JSON_HEADERS });
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new ApiError(400, "invalid_body", "גוף הבקשה חייב להיות אובייקט JSON");
}

// Pagination: ?limit (default 50, max 200) & ?cursor (opaque).
export function pageParams(url: URL): { limit: number; offset: number } {
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 50));
  let offset = 0;
  const cursor = url.searchParams.get("cursor");
  if (cursor) {
    const n = Number(Buffer.from(cursor, "base64url").toString("utf8"));
    if (Number.isInteger(n) && n >= 0) offset = n;
  }
  return { limit, offset };
}
export const nextCursor = (offset: number, limit: number, returned: number): string | null =>
  returned === limit ? Buffer.from(String(offset + limit)).toString("base64url") : null;
