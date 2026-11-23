import { errorResponse, HttpError, requireOrgRole, requireOwnOrg, requireUser } from "@/lib/server/auth";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import { findCompanyEventByICalUid } from "@/lib/server/googleCalendar";
import { normalizePhone } from "@/lib/phone";

// One-off: brings events from an old calendar into the CRM calendar as meetings (linked to the lead by phone, owned by
// the right team member) and ties each to its already-imported Google copy, so the company calendar sync can colour it
// by owner. They sync silently: nobody is invited.
type Item = { uid: string; title: string; startAt: string; endAt: string; notes?: string; ownerEmail?: string; phone?: string; kind: "zoom" | "office" | "event" };

export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const orgId = await requireOwnOrg(user);
    await requireOrgRole(user, orgId, ["owner", "admin"]);
    const { items } = (await request.json()) as { items?: Item[] };
    if (!Array.isArray(items) || !items.length || items.length > 200) throw new HttpError(400, "רשימת אירועים לא תקינה");
    const db = supabaseAdmin();

    const { data: types } = await db.from("appointment_types").select("id, name").eq("org_id", orgId);
    const typeId = async (kind: Item["kind"]) => {
      const want = kind === "zoom" ? "פגישת זום" : kind === "office" ? "פגישה במשרד" : "אירוע יומן";
      const found = types?.find((t) => t.name === want);
      if (found) return found.id as string;
      const { data } = await db.from("appointment_types").insert({ org_id: orgId, name: want, duration_minutes: 60 }).select("id").single();
      types?.push({ id: data!.id, name: want });
      return data!.id as string;
    };

    const result = { created: 0, skipped: 0, linkedToGoogle: 0, linkedToLead: 0, withOwner: 0, errors: [] as string[] };
    for (const it of items) {
      try {
        const { data: dup } = await db.from("appointments").select("id").eq("org_id", orgId).eq("start_at", it.startAt).eq("title", it.title).maybeSingle();
        if (dup) {
          result.skipped++;
          continue;
        }
        let contactId: string | null = null;
        const digits = normalizePhone(it.phone ?? "");
        if (digits) {
          const { data: c } = await db.from("contacts").select("id").eq("org_id", orgId).eq("phone_digits", digits).limit(1).maybeSingle();
          contactId = c?.id ?? null;
        }
        let ownerId: string | null = null;
        if (it.ownerEmail) {
          const { data: u } = await db.from("users").select("id").ilike("email", it.ownerEmail).maybeSingle();
          ownerId = u?.id ?? null;
        }
        const googleId = await findCompanyEventByICalUid(db, orgId, `${it.uid}-inv`).catch(() => null);
        const { error } = await db.from("appointments").insert({
          org_id: orgId,
          contact_id: contactId,
          type_id: await typeId(it.kind),
          title: it.title,
          start_at: it.startAt,
          end_at: it.endAt,
          notes: it.notes ?? null,
          owner_user_id: ownerId,
          company_google_event_id: googleId,
          silent_sync: true,
        });
        if (error) throw error;
        result.created++;
        if (googleId) result.linkedToGoogle++;
        if (contactId) result.linkedToLead++;
        if (ownerId) result.withOwner++;
      } catch (e) {
        result.errors.push(`${it.title}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
