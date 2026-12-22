import "server-only";
import type { Db } from "./supabaseAdmin";
import { ApiError, type ApiUser } from "./apiAuth";

// Shared by the /api/v1 task routes: how a task looks to an API client, and how a body is checked.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export type PublicTask = {
  id: string;
  title: string;
  lead_id: string | null;
  lead_name: string | null;
  assignee: string | null;
  due_date: string | null;
  due_time: string | null;
  done: boolean;
  created_at: string;
};

export const TASK_COLUMNS = "id, title, contact_id, assignee, due_date, due_time, done, created_at, contacts(name)";

export const publicTask = (r: Row): PublicTask => ({
  id: r.id,
  title: r.title,
  lead_id: r.contact_id ?? null,
  lead_name: r.contacts?.name ?? null,
  assignee: r.assignee ?? null,
  due_date: r.due_date ?? null,
  due_time: r.due_time ?? null,
  done: !!r.done,
  created_at: r.created_at,
});

const validDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().startsWith(s);

// A team member by name or email → the name tasks are assigned by (the app stores the assignee as the member's display name).
// "me" is the signed-in member (only when Claude is connected with a personal login, not with an API key).
export async function memberName(db: Db, orgId: string, who: string, user: ApiUser | null): Promise<string> {
  if (who.trim().toLowerCase() === "me") {
    if (user) return user.name;
    throw new ApiError(400, "unknown_assignee", "assignee=me עובד רק בחיבור אישי, לא עם מפתח API");
  }
  const { data } = await db.from("memberships").select("users(email, full_name)").eq("org_id", orgId);
  const want = who.trim().toLowerCase();
  for (const m of data ?? []) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const u = (m as any).users as { email?: string; full_name?: string } | null;
    const name = u?.full_name || u?.email || "";
    if (name && (name.toLowerCase() === want || (u?.email ?? "").toLowerCase() === want)) return name;
  }
  throw new ApiError(400, "unknown_assignee", `${who} אינו איש צוות בעסק`);
}

const ALLOWED = ["title", "lead_id", "assignee", "due_date", "due_time", "done"];

// Body → columns to write. Unknown keys are rejected; null clears (where a value may be empty).
export async function taskChanges(db: Db, orgId: string, body: Record<string, unknown>, user: ApiUser | null, current?: Row): Promise<Row> {
  const unknown = Object.keys(body).filter((k) => !ALLOWED.includes(k));
  if (unknown.length) throw new ApiError(400, "unknown_field", `שדות לא מוכרים: ${unknown.join(", ")}`);
  const out: Row = {};
  if ("title" in body) {
    const t = typeof body.title === "string" ? body.title.trim() : "";
    if (!t || t.length > 300) throw new ApiError(400, "invalid_field", "title חובה (עד 300 תווים)");
    out.title = t;
  }
  if ("assignee" in body) {
    out.assignee = body.assignee === null ? null : await memberName(db, orgId, String(body.assignee), user);
  }
  if ("due_date" in body) {
    if (body.due_date !== null && (typeof body.due_date !== "string" || !validDay(body.due_date))) throw new ApiError(400, "invalid_field", "due_date חייב להיות YYYY-MM-DD");
    out.due_date = body.due_date;
    if (body.due_date === null) out.due_time = null;
  }
  if ("due_time" in body) {
    if (body.due_time !== null && (typeof body.due_time !== "string" || !/^[0-2]\d:[0-5]\d$/.test(body.due_time))) throw new ApiError(400, "invalid_field", "due_time חייב להיות HH:MM");
    out.due_time = body.due_time;
  }
  if (out.due_time && !(out.due_date ?? current?.due_date)) throw new ApiError(400, "invalid_field", "due_time דורש due_date");
  if ("done" in body) {
    if (typeof body.done !== "boolean") throw new ApiError(400, "invalid_field", "done חייב להיות true/false");
    out.done = body.done;
  }
  return out;
}
