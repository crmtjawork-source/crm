import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "./supabaseAdmin";
import { env } from "./env";

// One-way sync: meetings in the CRM → the owner's Google Calendar.
// Changes to appointments are queued by a database trigger
// (calendar_sync_jobs) and pushed by the cron job.

const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"];
const TZ = "Asia/Jerusalem";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export function googleConfigured(): boolean {
  return !!(env.googleClientId() && env.googleClientSecret() && env.oauthStateSecret());
}

function sign(payload: string): string {
  return createHmac("sha256", env.oauthStateSecret()!).update(payload).digest("base64url");
}

export function makeState(userId: string, orgId: string, kind: "personal" | "company" | "drive" = "personal"): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, o: orgId, k: kind, e: Date.now() + 10 * 60_000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readState(state: string): { userId: string; orgId: string; kind: "personal" | "company" | "drive" } | null {
  const [payload, sig] = state.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (Date.now() > data.e) return null;
  return { userId: data.u, orgId: data.o, kind: data.k === "company" || data.k === "drive" ? data.k : "personal" };
}

export function authUrl(redirectUri: string, state: string, scopes: string[] = SCOPES): string {
  const q = new URLSearchParams({
    client_id: env.googleClientId()!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function tokenRequest(params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.googleClientId()!, client_secret: env.googleClientSecret()!, ...params }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google: ${json.error_description || json.error || res.status}`);
  return json as { access_token: string; expires_in: number; refresh_token?: string; id_token?: string; scope?: string };
}

export async function exchangeCode(code: string, redirectUri: string) {
  const t = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  let email: string | null = null;
  if (t.id_token) {
    try {
      email = JSON.parse(Buffer.from(t.id_token.split(".")[1], "base64url").toString()).email ?? null;
    } catch {
      email = null;
    }
  }
  return { ...t, email };
}

async function accessToken(db: Db, connectionId: string): Promise<string> {
  const { data: c } = await db.from("calendar_credentials").select("*").eq("connection_id", connectionId).single();
  if (!c) throw new Error("אין הרשאת גוגל שמורה");
  if (c.access_token && c.expires_at && new Date(c.expires_at).getTime() > Date.now() + 60_000) return c.access_token;
  const t = await tokenRequest({ refresh_token: c.refresh_token, grant_type: "refresh_token" });
  await db
    .from("calendar_credentials")
    .update({ access_token: t.access_token, expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString() })
    .eq("connection_id", connectionId);
  return t.access_token;
}

async function gcal(token: string, method: string, path: string, body?: unknown): Promise<Row | null> {
  const res = await fetch(`https://www.googleapis.com/calendar/v3/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204 || res.status === 410) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google Calendar ${res.status}: ${json.error?.message ?? ""}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return json;
}

function eventBody(a: Row, contact: Row | null, origin: string, agent?: string | null, inviteEmail?: string | null, colorId?: number | null) {
  const link = contact ? `${origin}/contacts/${contact.id}` : origin;
  const description = [
    agent ? `נציג: ${agent}` : null,
    contact ? `ליד: ${contact.name}` : null,
    contact?.phone ? `טלפון: ${contact.phone}` : null,
    a.notes ? `\n${a.notes}` : null,
    `\nבמערכת: ${link}`,
  ]
    .filter(Boolean)
    .join("\n");
  const url = (a.notes ?? "").match(/https?:\/\/\S+/)?.[0];
  return {
    summary: a.title,
    description,
    location: url ?? (a.notes && a.notes.length < 120 ? a.notes : undefined),
    start: { dateTime: a.start_at, timeZone: TZ },
    end: { dateTime: a.end_at, timeZone: TZ },
    extendedProperties: { private: { crmAppointmentId: a.id } },
    // The colour of the meeting's owner, so the calendar shows at a glance whose meeting it is.
    colorId: colorId ? String(colorId) : undefined,
    // The lead gets a Google Calendar invitation (sent via sendUpdates=all).
    ...(inviteEmail ? { attendees: [{ email: inviteEmail, displayName: contact?.name || undefined }] } : {}),
  };
}

async function companyConnection(db: Db, orgId: string | null): Promise<Row | null> {
  if (!orgId) return null;
  const { data } = await db.from("calendar_connections").select("*").eq("org_id", orgId).eq("provider", "google").eq("kind", "company").maybeSingle();
  return data;
}

export async function processCalendarJobs(db: Db, origin: string): Promise<number> {
  if (!googleConfigured()) return 0;
  const { data: jobs } = await db.from("calendar_sync_jobs").select("*").is("done_at", null).lt("attempts", 5).order("created_at").limit(30);
  let done = 0;
  for (const job of jobs ?? []) {
    const finish = (error: string | null) =>
      db.from("calendar_sync_jobs").update({ done_at: error ? null : new Date().toISOString(), error, attempts: job.attempts + 1 }).eq("id", job.id);
    try {
      const company = job.target === "company";
      // One company calendar for everyone: personal-calendar jobs are no longer processed.
      if (!company) {
        await db.from("calendar_sync_jobs").update({ done_at: new Date().toISOString(), error: "יומנים אישיים בוטלו — יש יומן חברה אחד" }).eq("id", job.id);
        continue;
      }
      const conn = await companyConnection(db, job.org_id);
      if (!conn) {
        await db.from("calendar_sync_jobs").update({ done_at: new Date().toISOString(), error: "יומן החברה לא מחובר" }).eq("id", job.id);
        continue;
      }
      const token = await accessToken(db, conn.id);
      const cal = encodeURIComponent(conn.calendar_id);
      if (job.op === "delete") {
        if (job.google_event_id) await gcal(token, "DELETE", `calendars/${cal}/events/${encodeURIComponent(job.google_event_id)}?sendUpdates=all`).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
        await finish(null);
        done++;
        continue;
      }
      const { data: a } = await db.from("appointments").select("*").eq("id", job.appointment_id).maybeSingle();
      if (!a) {
        await finish(null);
        continue;
      }
      const { data: contact } = a.contact_id ? await db.from("contacts").select("id, name, phone, email").eq("id", a.contact_id).maybeSingle() : { data: null };
      let agent: string | null = null;
      if (a.owner_user_id) {
        const { data: u } = await db.from("users").select("full_name, email").eq("id", a.owner_user_id).maybeSingle();
        agent = u?.full_name || u?.email || null;
      }
      // Meetings brought in from the old calendar never invite anyone.
      const sendUpdates = a.silent_sync ? "none" : "all";
      // Invite the lead once: from the company calendar when the business has one
      // connected (the invitation comes from the company), otherwise from the agent's own calendar.
      let inviteEmail: string | null = null;
      const email = typeof contact?.email === "string" ? contact.email.trim() : "";
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        inviteEmail = a.silent_sync ? null : email;
      }
      let colorId: number | null = null;
      if (a.owner_user_id) {
        const { data: mem } = await db.from("memberships").select("calendar_color").eq("org_id", a.org_id).eq("user_id", a.owner_user_id).maybeSingle();
        colorId = mem?.calendar_color ?? null;
      }
      const body = eventBody(a, contact, origin, agent, inviteEmail, colorId);
      const idColumn = company ? "company_google_event_id" : "google_event_id";
      let eventId = a[idColumn] as string | null;
      if (eventId) {
        try {
          await gcal(token, "PATCH", `calendars/${cal}/events/${encodeURIComponent(eventId)}?sendUpdates=${sendUpdates}`, body);
        } catch (e) {
          if ((e as { status?: number }).status !== 404) throw e;
          eventId = null; // deleted in Google — create it again
        }
      }
      if (!eventId) {
        const created = await gcal(token, "POST", `calendars/${cal}/events?sendUpdates=${sendUpdates}`, body);
        await db.from("appointments").update({ [idColumn]: created?.id ?? null }).eq("id", a.id);
      }
      await db.from("calendar_connections").update({ last_error: null }).eq("id", conn.id);
      await finish(null);
      done++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await finish(message);
      if (/invalid_grant/.test(message) && job.org_id) {
        await db.from("calendar_connections").update({ last_error: "ההרשאה לגוגל בוטלה — צריך לחבר מחדש" }).eq("org_id", job.org_id).eq("kind", "company");
      }
    }
  }
  return done;
}

// Used by the one-off import of an old calendar: finds the Google event an imported copy became (by its iCalUID).
export async function findCompanyEventByICalUid(db: Db, orgId: string, iCalUid: string): Promise<string | null> {
  const conn = await companyConnection(db, orgId);
  if (!conn) return null;
  const token = await accessToken(db, conn.id);
  const cal = encodeURIComponent(conn.calendar_id);
  const res = await gcal(token, "GET", `calendars/${cal}/events?iCalUID=${encodeURIComponent(iCalUid)}&maxResults=5`);
  const item = (res?.items as Row[] | undefined)?.find((e) => e.status !== "cancelled");
  return item?.id ?? null;
}
