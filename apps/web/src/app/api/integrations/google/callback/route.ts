import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import { exchangeCode, readState } from "@/lib/server/googleCalendar";
import { handleDriveConnected as driveConnected } from "@/lib/server/driveConnect";

// Google redirects here after consent. The signed state says who started it.
export async function GET(request: Request) {
  const url = new URL(request.url);
  let page = "calendar";
  const back = (result: string) => Response.redirect(`${url.origin}/settings/${page}?google=${result}`, 302);
  const state = readState(url.searchParams.get("state") ?? "");
  const code = url.searchParams.get("code");
  if (state?.kind === "drive") page = "drive";
  if (!state || !code) return back(url.searchParams.get("error") === "access_denied" ? "denied" : "error");

  try {
    const db = supabaseAdmin();
    const t = await exchangeCode(code, `${url.origin}/api/integrations/google/callback`);
    if (!t.refresh_token) return back("no_refresh");
    if (state.kind === "drive") return driveConnected(db, state, t, url.origin);
    const { data: conn, error } = await db
      .from("calendar_connections")
      .upsert({ org_id: state.orgId, user_id: state.userId, provider: "google", kind: state.kind, account_email: t.email, last_error: null }, { onConflict: "org_id,user_id,provider,kind" })
      .select("id")
      .single();
    if (error || !conn) throw error;
    await db.from("calendar_credentials").upsert({
      connection_id: conn.id,
      refresh_token: t.refresh_token,
      access_token: t.access_token,
      expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(),
    });
    // The company calendar takes every upcoming meeting of the business.
    if (state.kind === "company") {
      const { data: all } = await db.from("appointments").select("id").eq("org_id", state.orgId).gt("end_at", new Date().toISOString());
      const rows = (all ?? []).map((a) => ({ appointment_id: a.id, op: "upsert", target: "company", org_id: state.orgId }));
      for (let i = 0; i < rows.length; i += 200) await db.from("calendar_sync_jobs").insert(rows.slice(i, i + 200));
      return back("company_connected");
    }
    // Calendars are company-wide only; a personal connection is not accepted.
    await db.from("calendar_connections").delete().eq("id", conn.id);
    return back("connected");
  } catch (err) {
    console.error("google callback failed", err);
    return back("error");
  }
}
