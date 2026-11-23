import { errorResponse, HttpError, requireOrgRole, requireOwnOrg, requireUser } from "@/lib/server/auth";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";

// Sets the colour of a member's meetings on the company Google Calendar (1..11, or null = default) and
// re-syncs their upcoming meetings so the colour shows up there.
export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const orgId = await requireOwnOrg(user);
    await requireOrgRole(user, orgId, ["owner", "admin"]);
    const { membershipId, color } = (await request.json()) as { membershipId?: string; color?: number | null };
    if (!membershipId) throw new HttpError(400, "חסר חבר צוות");
    if (color !== null && color !== undefined && !(Number.isInteger(color) && color >= 1 && color <= 11)) throw new HttpError(400, "צבע לא תקין");
    const db = supabaseAdmin();
    const { data: m } = await db.from("memberships").select("id, user_id").eq("id", membershipId).eq("org_id", orgId).maybeSingle();
    if (!m) throw new HttpError(404, "חבר הצוות לא נמצא");
    const { error } = await db.from("memberships").update({ calendar_color: color ?? null }).eq("id", m.id);
    if (error) throw error;
    // Re-push this member's upcoming meetings to the company calendar.
    const { data: appts } = await db.from("appointments").select("id").eq("org_id", orgId).eq("owner_user_id", m.user_id).gt("end_at", new Date().toISOString());
    const rows = (appts ?? []).map((a) => ({ appointment_id: a.id, op: "upsert", target: "company", org_id: orgId }));
    for (let i = 0; i < rows.length; i += 200) await db.from("calendar_sync_jobs").insert(rows.slice(i, i + 200));
    return Response.json({ ok: true, resynced: rows.length });
  } catch (err) {
    return errorResponse(err);
  }
}
