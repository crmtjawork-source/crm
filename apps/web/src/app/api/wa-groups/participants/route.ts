import { errorResponse, HttpError, requireOwnOrg, requireUser } from "@/lib/server/auth";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import * as evo from "@/lib/server/evolution";
import { normalizePhone } from "@/lib/server/phone";
import { channelIsUp } from "@/lib/server/waHealth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const digitsOf = (jid: string | undefined | null): string | null => {
  if (!jid) return null;
  const s = String(jid);
  if (s.includes("@") && !s.endsWith("@s.whatsapp.net") && !s.endsWith("@c.us")) return null; // @lid etc.
  return normalizePhone(s.split("@")[0].split(":")[0]);
};

// GET ?conversationId=…  → the phone numbers of a group chat's participants. The browser matches them
// against the leads and records it is allowed to see (so permissions apply there, not here).
// Sources: the gateway's participant list, plus anyone who has written in the group.
export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    const orgId = await requireOwnOrg(user);
    const conversationId = new URL(request.url).searchParams.get("conversationId");
    if (!conversationId) throw new HttpError(400, "חסר מזהה שיחה");

    // Runs as the user: they can only open conversations they can see.
    const { data: conv } = await user.db.from("conversations").select("id, org_id, channel_id, wa_jid, external_thread_id, is_group").eq("id", conversationId).eq("org_id", orgId).maybeSingle();
    if (!conv || !conv.is_group) throw new HttpError(404, "השיחה לא נמצאה");

    const db = supabaseAdmin();
    const jid = conv.wa_jid ?? conv.external_thread_id;
    const phones = new Set<string>();
    let unresolved = 0;
    let gateway: "ok" | "down" | "failed" = "down";

    const { data: ch } = conv.channel_id ? await db.from("channels").select("*").eq("id", conv.channel_id).maybeSingle() : { data: null };
    if (ch?.provider === "evolution" && channelIsUp(ch) && jid) {
      try {
        const parts = await evo.groupParticipants(ch.external_id, jid);
        for (const p of parts) {
          const d = digitsOf(p.phoneNumber) ?? digitsOf(p.id ?? p.jid);
          if (d) phones.add(d);
          else unresolved++;
        }
        gateway = "ok";
      } catch {
        gateway = "failed";
      }
    }

    // Anyone who wrote in the group (their number rides on the message).
    const { data: senders } = await db.from("messages").select("sender_jid").eq("conversation_id", conv.id).not("sender_jid", "is", null).limit(2000);
    for (const m of (senders ?? []) as Row[]) {
      const d = digitsOf(m.sender_jid);
      if (d) phones.add(d);
    }

    return Response.json({ phones: [...phones], unresolved, gateway });
  } catch (err) {
    return errorResponse(err);
  }
}
