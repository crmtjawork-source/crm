import { errorResponse, HttpError, requireOrgRole, requireOwnOrg, requireUser } from "@/lib/server/auth";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import { loadAutomationDefaults } from "@/lib/server/waHealth";

// Business-wide settings an admin can change.
export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const orgId = await requireOwnOrg(user);
    await requireOrgRole(user, orgId, ["owner", "admin"]);
    const body = (await request.json()) as {
      meetingReminders?: boolean;
      mergeRepeatLeads?: boolean;
      companySignature?: { image?: string; name?: string; title?: string; senderName?: string; senderEmail?: string } | null;
      lostReasons?: string[];
      waGroupKinds?: string[];
      matchingConfig?: unknown;
      afterMeetingChannelId?: string | null;
    };
    const patch: Record<string, unknown> = {};
    if (typeof body.meetingReminders === "boolean") patch.meeting_reminders = body.meetingReminders;
    if (typeof body.mergeRepeatLeads === "boolean") patch.merge_repeat_leads = body.mergeRepeatLeads;
    if (Array.isArray(body.lostReasons)) {
      patch.lost_reasons = [...new Set(body.lostReasons.filter((r): r is string => typeof r === "string").map((r) => r.trim().slice(0, 120)).filter(Boolean))].slice(0, 30);
    }
    if (Array.isArray(body.waGroupKinds)) {
      patch.wa_group_kinds = [...new Set(body.waGroupKinds.filter((r): r is string => typeof r === "string").map((r) => r.trim().slice(0, 60)).filter(Boolean))].slice(0, 12);
    }
    if ("companySignature" in body) {
      const sig = body.companySignature;
      if (sig === null) patch.company_signature = null;
      else if (sig && typeof sig.image === "string" && (sig.image === "" || (/^data:image\/(png|jpeg);base64,/.test(sig.image) && sig.image.length < 600_000)))
        patch.company_signature = {
          image: sig.image,
          name: sig.name?.trim().slice(0, 120) || undefined,
          title: sig.title?.trim().slice(0, 120) || undefined,
          senderName: sig.senderName?.trim().slice(0, 120) || undefined,
          senderEmail: sig.senderEmail?.trim().slice(0, 160) || undefined,
        };
      else throw new HttpError(400, "החתימה לא תקינה — יש לצייר או להעלות תמונה קטנה יותר");
    }
    if (body.matchingConfig && typeof body.matchingConfig === "object") {
      const json = JSON.stringify(body.matchingConfig);
      if (json.length > 20_000) throw new HttpError(400, "ההגדרות גדולות מדי");
      patch.matching_config = JSON.parse(json);
    }
    if ("afterMeetingChannelId" in body) {
      const db = supabaseAdmin();
      const current = await loadAutomationDefaults(db, orgId);
      const next = { ...current };
      if (!body.afterMeetingChannelId) delete next.after_meeting_channel_id;
      else {
        const { data: ch } = await db.from("channels").select("id").eq("id", body.afterMeetingChannelId).eq("org_id", orgId).eq("active", true).in("provider", ["green_api", "evolution"]).maybeSingle();
        if (!ch) throw new HttpError(400, "המספר שנבחר לא נמצא או לא פעיל");
        next.after_meeting_channel_id = ch.id;
      }
      patch.automation_defaults = next;
    }
    if (!Object.keys(patch).length) throw new HttpError(400, "אין מה לעדכן");
    const { error } = await supabaseAdmin().from("organizations").update(patch).eq("id", orgId);
    if (error) throw error;
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
