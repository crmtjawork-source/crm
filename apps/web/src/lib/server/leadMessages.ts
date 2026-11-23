import "server-only";
import type { Db } from "./supabaseAdmin";
import { isOnlineMeeting, renderTemplate } from "@/lib/templates";
import type { Appointment, Contact } from "@/lib/types";
import { sendToContact, userGatewayChannel, type MediaType } from "./whatsapp";
import { env } from "./env";
import { channelDownReason, channelIsUp } from "./waHealth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export type Attachment = { url: string; type: MediaType; name?: string | null };

// Renders a ready-made message (or takes free text) for a lead, filling in
// the lead, the sending agent and the meeting. A template's file comes along.
export async function composeForLead(
  db: Db,
  args: { orgId: string; contactId: string; userId?: string | null; templateId?: string | null; text?: string | null; appointmentId?: string | null; origin?: string }
): Promise<{ text: string; templateName: string | null; attachment: Attachment | null; contact: Row }> {
  const { data: contact } = await db.from("contacts").select("*").eq("id", args.contactId).eq("org_id", args.orgId).maybeSingle();
  if (!contact) throw new Error("הליד לא נמצא");
  let text = args.text?.trim() ?? "";
  if (!args.templateId) return { text, templateName: null, attachment: null, contact };

  let { data: template } = await db
    .from("message_templates")
    .select("name, body, quick_action, attachment_url, attachment_type, attachment_name")
    .eq("id", args.templateId)
    .eq("org_id", args.orgId)
    .maybeSingle();
  if (!template) throw new Error("ההודעה המוכנה לא נמצאה");

  let appt: Row | null = null;
  if (!text) {
    let appointmentId = args.appointmentId ?? null;
    // A meeting message sent by an automation (e.g. stage → "meeting set")
    // uses the lead's next meeting on the calendar.
    if (!appointmentId && /\{\{\s*meeting_/.test(template.body)) {
      const { data: next } = await db
        .from("appointments")
        .select("id")
        .eq("contact_id", args.contactId)
        .gt("end_at", new Date().toISOString())
        .order("start_at")
        .limit(1)
        .maybeSingle();
      if (!next) throw new Error("אין לליד פגישה עתידית ביומן — ההודעה לא נשלחה");
      appointmentId = next.id;
    }
    if (appointmentId) ({ data: appt } = await db.from("appointments").select("*, appointment_types(name)").eq("id", appointmentId).maybeSingle());
    // Online vs. in-person confirmation, by the meeting's type.
    if (appt && (template.quick_action === "meeting_online" || template.quick_action === "meeting_office")) {
      const want = isOnlineMeeting(appt.appointment_types?.name ?? appt.title ?? "") ? "meeting_online" : "meeting_office";
      if (want !== template.quick_action) {
        const { data: other } = await db
          .from("message_templates")
          .select("name, body, quick_action, attachment_url, attachment_type, attachment_name")
          .eq("org_id", args.orgId)
          .eq("quick_action", want)
          .maybeSingle();
        if (other) template = other;
      }
    }
    const { data: user } = args.userId ? await db.from("users").select("full_name").eq("id", args.userId).maybeSingle() : { data: null };
    text = renderTemplate(template.body, {
      contact: {
        id: contact.id,
        name: contact.name,
        phone: contact.phone ?? undefined,
        email: contact.email ?? undefined,
        fields: contact.fields ?? {},
        tags: contact.tags ?? [],
        attribution: {},
        noAnswerCount: contact.no_answer_count ?? 0,
        bookingToken: contact.booking_token ?? undefined,
        createdAt: contact.created_at,
      } as Contact,
      agentName: user?.full_name || undefined,
      appointment: appt ? ({ id: appt.id, typeId: appt.type_id, title: appt.title, startAt: appt.start_at, endAt: appt.end_at, notes: appt.notes ?? undefined, createdAt: appt.created_at } as Appointment) : undefined,
      origin: args.origin ?? env.appUrl(),
      bookingToken: contact.booking_token ?? undefined,
    });
  }
  const attachment = template.attachment_url ? { url: template.attachment_url, type: template.attachment_type as MediaType, name: template.attachment_name } : null;
  return { text, templateName: template.name, attachment, contact };
}

// Which WhatsApp sends to this lead. With preferOwner (everything except the
// welcome message) it is the personal WhatsApp of whoever handles the lead: its
// owner, or — when nobody owns it — the person who acted (booked the meeting…).
// It never quietly falls back to the company number: a handled lead whose agent
// has no WhatsApp linked is an error to fix, not a message from the wrong sender.
// Only unowned leads with no acting person (and the welcome) use the business number.
// "After meeting" messages always go out from one fixed number (set in the message-templates settings),
// whoever handles the lead. Null when the template isn't the after-meeting one or no number is set.
export async function afterMeetingChannel(db: Db, orgId: string, templateId?: string | null): Promise<Row | null> {
  if (!templateId) return null;
  const { data: t } = await db.from("message_templates").select("quick_action").eq("id", templateId).eq("org_id", orgId).maybeSingle();
  if (t?.quick_action !== "after_meeting") return null;
  const { data: org } = await db.from("organizations").select("automation_defaults").eq("id", orgId).maybeSingle();
  const id = org?.automation_defaults?.after_meeting_channel_id;
  if (!id) return null;
  const { data: ch } = await db.from("channels").select("*").eq("id", id).eq("org_id", orgId).eq("active", true).maybeSingle();
  return ch ?? null;
}

export async function pickChannel(db: Db, orgId: string, contact: Row, preferOwner: boolean, actingUserId?: string | null): Promise<string | null> {
  if (preferOwner) {
    let handlerId: string | null = null;
    if (contact.owner_email) {
      const { data: u } = await db.from("users").select("id").ilike("email", contact.owner_email).maybeSingle();
      handlerId = u?.id ?? null;
    } else handlerId = actingUserId ?? null;
    if (handlerId) {
      const own = await userGatewayChannel(db, orgId, handlerId);
      if (own) return own.id;
      throw new Error("לאיש הצוות שמטפל בליד אין וואטסאפ אישי מחובר — צריך לחבר אותו בהגדרות (ההודעה לא נשלחת ממספר החברה)");
    }
  }
  const { data: def } = await db.from("channels").select("id").eq("org_id", orgId).eq("active", true).eq("is_default", true).limit(1).maybeSingle();
  return def?.id ?? null;
}

// Sends text and/or a file and notes it on the lead's timeline. A caption
// rides on the file when it fits; voice notes can't carry one, so the text
// goes first.
export async function sendLeadMessage(
  db: Db,
  args: { orgId: string; channelId: string; contactId: string; text: string; attachment?: Attachment | null; label: string; userId?: string | null; origin: "crm" | "automation" }
) {
  const text = args.text.trim();
  const file = args.attachment ?? null;
  if (!text && !file) throw new Error("ההודעה ריקה");
  const base = { orgId: args.orgId, contactId: args.contactId, channelId: args.channelId, origin: args.origin, sentBy: args.userId ?? null };
  const captionFits = file && file.type !== "voice" && text.length <= 1000;
  let message: Row | null = null;
  if (text && !captionFits) message = await sendToContact(db, { ...base, content: { kind: "text", body: text } });
  if (file) {
    message = await sendToContact(db, {
      ...base,
      content: { kind: "media", url: file.url, mediaType: file.type, fileName: file.name ?? undefined, caption: captionFits ? text : undefined },
    });
  }
  const fileNote = file ? ` + ${{ image: "תמונה", video: "סרטון", gif: "גיף", document: "קובץ", voice: "הקלטה" }[file.type]}` : "";
  await db.from("activities").insert({ org_id: args.orgId, contact_id: args.contactId, type: "note", text: `💬 ${args.label}${fileNote}\n${text}`.trim() });
  return message;
}

// Sends reminders whose time has come. Each row is claimed first, so two
// overlapping cron runs never send the same reminder twice.
export async function sendDueScheduledMessages(db: Db): Promise<number> {
  // A run that died mid-send leaves rows in "sending". Whether WhatsApp got
  // the message is unknown, so they're marked failed rather than resent.
  await db
    .from("scheduled_messages")
    .update({ status: "failed", error: "השליחה נקטעה — לא ידוע אם ההודעה יצאה" })
    .eq("status", "sending")
    .lt("send_at", new Date(Date.now() - 10 * 60_000).toISOString());

  const { data: due } = await db.from("scheduled_messages").select("*").eq("status", "pending").lte("send_at", new Date().toISOString()).order("send_at").limit(25);
  let sent = 0;
  for (const row of due ?? []) {
    // WhatsApp down / not set up: don't burn the reminder as failed. It stays pending
    // with the reason (visible in the UI) and goes out by itself once connected —
    // unless the meeting passed (cancelled below) or it waited too long.
    const unavailable = await whatsAppUnavailableFor(db, row);
    if (unavailable) {
      if (row.appointment_id) {
        const { data: appt } = await db.from("appointments").select("start_at").eq("id", row.appointment_id).maybeSingle();
        if (!appt || new Date(appt.start_at).getTime() < Date.now()) {
          await db.from("scheduled_messages").update({ status: "cancelled", error: "הפגישה כבר עברה בזמן שהוואטסאפ היה מנותק", hold_reason: null }).eq("id", row.id).eq("status", "pending");
          continue;
        }
      }
      if (row.held_at && Date.now() - new Date(row.held_at).getTime() > 72 * 3600_000) {
        await db.from("scheduled_messages").update({ status: "failed", error: `לא נשלחה — הוואטסאפ היה לא זמין יותר מ-72 שעות (${unavailable})`, hold_reason: null }).eq("id", row.id).eq("status", "pending");
        continue;
      }
      await db.from("scheduled_messages").update({ hold_reason: unavailable, held_at: row.held_at ?? new Date().toISOString() }).eq("id", row.id).eq("status", "pending");
      continue;
    }
    const { data: claimed } = await db.from("scheduled_messages").update({ status: "sending" }).eq("id", row.id).eq("status", "pending").select("id");
    if (!claimed?.length) continue;
    try {
      if (row.appointment_id) {
        const { data: appt } = await db.from("appointments").select("start_at").eq("id", row.appointment_id).maybeSingle();
        if (!appt || new Date(appt.start_at).getTime() < Date.now()) {
          await db.from("scheduled_messages").update({ status: "cancelled", error: "הפגישה כבר עברה" }).eq("id", row.id);
          continue;
        }
      }
      const { text, attachment, contact } = await composeForLead(db, { orgId: row.org_id, contactId: row.contact_id, userId: row.created_by, templateId: row.template_id, text: row.body, appointmentId: row.appointment_id });
      // Queued by the database (any meeting) → decided now: owner's WhatsApp, else the business number.
      const channelId = row.channel_id ?? (await pickChannel(db, row.org_id, contact, true, row.created_by));
      if (!channelId) throw new Error("אין חיבור וואטסאפ לשליחה");
      await sendLeadMessage(db, { orgId: row.org_id, channelId, contactId: row.contact_id, text, attachment, label: `נשלח אוטומטית: ${row.label}`, userId: row.created_by, origin: "automation" });
      await db.from("scheduled_messages").update({ status: "sent", sent_at: new Date().toISOString(), error: null, hold_reason: null }).eq("id", row.id);
      sent++;
    } catch (err) {
      await db.from("scheduled_messages").update({ status: "failed", error: err instanceof Error ? err.message : String(err) }).eq("id", row.id);
    }
  }
  return sent;
}

// Why this scheduled message can't go out right now, or null when WhatsApp can carry it.
async function whatsAppUnavailableFor(db: Db, row: Row): Promise<string | null> {
  try {
    const { data: contact } = await db.from("contacts").select("*").eq("id", row.contact_id).maybeSingle();
    if (!contact) return null; // the normal path reports a missing lead
    const channelId = row.channel_id ?? (await pickChannel(db, row.org_id, contact, true, row.created_by));
    if (!channelId) return "לא מוגדר חיבור וואטסאפ";
    const { data: ch } = await db.from("channels").select("*").eq("id", channelId).maybeSingle();
    return channelIsUp(ch) ? null : channelDownReason(ch);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
