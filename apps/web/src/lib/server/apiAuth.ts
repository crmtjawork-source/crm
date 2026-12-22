import "server-only";
import { createHash, randomBytes } from "crypto";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { env } from "./env";
import { supabaseAdmin, type Db } from "./supabaseAdmin";

// Public API (/api/v1) and the MCP server: authentication, permissions, rate limit and audit.
//
// Two kinds of caller:
//   API key ("crm_…")    another tool. Runs with the service role; the key's own permissions are the limit.
//   Team member (a JWT)  someone who connected Claude with OAuth (Supabase Auth issues the token). ctx.db then runs
//                        AS that person, so the database's row-level security decides what they see and change:
//                        exactly what their role allows in the app, never more.

export type Level = "none" | "read" | "write";
export type ApiPermissions = {
  leads?: Level;
  // Per object type id; "*" covers every table not listed.
  objects?: Record<string, Level>;
};

export type ApiUser = {
  id: string;
  email: string;
  // Display name — also how tasks are assigned (see tasks.assignee).
  name: string;
  role: string;
  leadsScope: string;
};

export type ApiContext = {
  // Service role for an API key; the signed-in member (RLS applies) for a user token.
  db: Db;
  orgId: string;
  keyId: string | null;
  keyName: string;
  user: ApiUser | null;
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

// Tasks follow an API key's "leads" permission. For a member, row-level security already limits them
// (a role without leads still has its own tasks).
export function tasksLevel(ctx: ApiContext): Level {
  return ctx.user ? "write" : leadsLevel(ctx.permissions);
}

export function requireLevel(have: Level, need: "read" | "write", what: string): void {
  if (RANK[have] < RANK[need]) {
    throw new ApiError(403, "forbidden", `אין הרשאת ${need === "write" ? "כתיבה" : "קריאה"} ל${what}`);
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
  // A JWT (three dot-separated parts) is a team member's token; API keys start with "crm_" and have no dots.
  if (!key.startsWith("crm_") && key.split(".").length === 3) return authenticateMember(request, key);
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
    user: null,
    permissions: normalizePermissions(row.permissions),
    method: request.method,
    path: url.pathname,
  };
}

async function authenticateMember(request: Request, token: string): Promise<ApiContext> {
  const db = createClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Asks the auth server, so a disconnected app or a signed-out session is refused right away.
  const { data: auth, error } = await db.auth.getUser(token);
  if (error || !auth.user) throw new ApiError(401, "invalid_token", "החיבור פג — יש להתחבר מחדש");
  const userId = auth.user.id;
  const wait = checkRate(`user:${userId}`);
  if (wait) throw new ApiError(429, "rate_limited", `יותר מדי בקשות — לנסות שוב בעוד ${wait} שניות`);
  const { data: m, error: memberError } = await db
    .from("memberships")
    .select("org_id, role, users(email, full_name), roles(leads_scope, object_access)")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (memberError) throw memberError;
  if (!m) throw new ApiError(403, "no_organization", "המשתמש לא משויך לארגון");
  // Many-to-one embeds come back as a single object.
  const profile = m.users as unknown as { email: string | null; full_name: string | null } | null;
  // Owners and admins are never limited by a role; neither is a member without one (same rule as the SQL helpers).
  const limits = m.role === "owner" || m.role === "admin" ? null : (m.roles as unknown as { leads_scope: string; object_access: Record<string, string> | null } | null);
  const email = (profile?.email ?? auth.user.email ?? "").toLowerCase();
  const name = profile?.full_name || profile?.email || email;
  const leadsScope = limits?.leads_scope ?? "all";
  const objects: Record<string, Level> = { "*": "write" };
  for (const [typeId, access] of Object.entries(limits?.object_access ?? {})) if (access === "none") objects[typeId] = "none";
  return {
    db,
    orgId: m.org_id,
    keyId: null,
    keyName: `${name} דרך Claude`,
    user: { id: userId, email, name, role: m.role, leadsScope },
    permissions: { leads: leadsScope === "none" ? "none" : "write", objects },
    method: request.method,
    path: new URL(request.url).pathname,
  };
}

// The log is written with the service role: members can't write (or fake) it. A member's entries carry their name.
function audit(ctx: ApiContext, status: number, detail?: string) {
  const text = [ctx.user ? ctx.keyName : null, detail].filter(Boolean).join(": ");
  after(async () => {
    await supabaseAdmin()
      .from("api_audit")
      .insert({ org_id: ctx.orgId, key_id: ctx.keyId, method: ctx.method, path: ctx.path, status, detail: text ? text.slice(0, 500) : null });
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
    if (request.method !== "GET") audit(ctx, res.status);
    return res;
  } catch (e) {
    let err: unknown = e;
    // Row-level security refused the write: the member's role doesn't allow it.
    if (ctx?.user && (err as { code?: string } | null)?.code === "42501") err = new ApiError(403, "forbidden", "אין לך הרשאה לפעולה הזו");
    if (err instanceof ApiError) {
      if (ctx) audit(ctx, err.status, err.message);
      return Response.json({ error: { code: err.code, message: err.message } }, { status: err.status, headers: JSON_HEADERS });
    }
    console.error("api v1 failed", err);
    if (ctx) audit(ctx, 500, err instanceof Error ? err.message : "error");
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
