"use client";

import { useState } from "react";
import { useStore } from "@/lib/store";
import { apiPost, ApiError } from "@/lib/api";
import { useMyGateway } from "@/lib/useMyGateway";
import type { Appointment, Contact } from "@/lib/types";
import { WhatsAppSheet } from "./WhatsAppSheet";
import { MeetingSheet } from "./MeetingSheet";

// Stage each action moves the lead's open deal to: the first stage whose
// name contains this. "No answer" only moves a deal still in the first stage.
// A "no answer N" handling status (also the short "ללמ N" spelling, and "ללמ קבענו").
export const NO_ANSWER_STATUS = /^((ללא מענה|ללמ) ?\d|ללמ קבענו)/;
export const STAGE_FOR = { noAnswer: "ללא מענה", meeting: "נקבעה פגישה", afterMeeting: "אחרי פגישה" };
// The meeting stage is called "נקבעה פגישה" in some pipelines and "תואמה פגישה" in others.
export const stageNameMatches = (stageName: string, key: string) => (key === STAGE_FOR.meeting ? [key, "תואמה פגישה"] : [key]).some((k) => stageName.includes(k));

type Composer = { templateId?: string; appointment?: Appointment } | null;

// The lead-card actions (no answer / meeting / after meeting), shared by the
// card's buttons and by moving a lead between pipeline stages. `moved` means
// the deal is already in the action's stage (it was just dragged there).
export function useLeadActions(contact: Contact, { openMeeting = false } = {}) {
  const { opportunities, pipelines, messageTemplates, afterMeetingChannelId, members, currentMemberId, leadStatuses, automations, moveOpportunity, runStageAutomations, updateContact, addNote, setHandlingStatus } =
    useStore();
  const [composer, setComposer] = useState<Composer>(null);
  const [scheduling, setScheduling] = useState<{ moved: boolean } | null>(openMeeting ? { moved: true } : null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const { ready: autoSend } = useMyGateway();
  const agentName = members.find((m) => m.id === currentMemberId)?.name;
  const templateFor = (action: string) => messageTemplates.find((t) => t.quickAction === action)?.id;
  // A message written for exactly this status (a template with the status's own
  // name, e.g. "ללמ 1 דני ואוהד"); otherwise the generic "no answer N" one.
  const templateForStatus = (status: string | undefined, level: number) =>
    (status && messageTemplates.find((t) => t.name === status)?.id) || templateFor(`no_answer_${Math.min(level, 4)}`);

  // An active automation on entering this stage sends the message itself (or, set to ask first, opens it for approval).
  function stageAutomation(stageName: string) {
    const opp = opportunities.find((o) => o.contactId === contact.id && o.status === "open");
    const stage = pipelines.find((p) => p.id === opp?.pipelineId)?.stages.find((st) => stageNameMatches(st.name, stageName));
    return stage ? automations.find((a) => a.active && a.trigger.type === "stage_change" && a.trigger.stageId === stage.id && a.steps.some((st) => st.type === "send_message")) : undefined;
  }
  const statusAutomation = (status: string) => automations.find((a) => a.active && a.trigger.type === "status_changed" && a.trigger.status === status && a.steps.some((st) => st.type === "send_message"));
  const stageAutomated = (stageName: string) => Boolean(stageAutomation(stageName));
  const sentNotice = (a: { confirmBeforeSend: boolean } | undefined, sent: string) => (a?.confirmBeforeSend ? "ההודעה מוכנה לאישור" : sent);

  async function moveTo(stageName: string, onlyFromFirst = false): Promise<boolean> {
    const opp = opportunities.find((o) => o.contactId === contact.id && o.status === "open");
    const pipeline = opp && pipelines.find((p) => p.id === opp.pipelineId);
    const target = pipeline?.stages.find((s) => stageNameMatches(s.name, stageName));
    if (!opp || !pipeline || !target || opp.stageId === target.id) return false;
    if (onlyFromFirst && pipeline.stages[0]?.id !== opp.stageId) return false;
    return moveOpportunity(opp.id, target.id);
  }

  // With a linked WhatsApp the message goes out on its own; otherwise (or if
  // sending fails) WhatsApp opens on the agent's phone with the text ready.
  async function deliver(templateId: string | undefined, appointment?: Appointment) {
    const template = messageTemplates.find((t) => t.id === templateId);
    // The "after meeting" message goes out by itself from the fixed number, whatever the agent's own WhatsApp is.
    const fixedSender = template?.quickAction === "after_meeting" && Boolean(afterMeetingChannelId);
    if ((!autoSend && !fixedSender) || !template || (!template.body.trim() && !template.attachment)) {
      setComposer({ templateId, appointment });
      return;
    }
    setNotice({ ok: true, text: `שולח: ${template.name}…` });
    try {
      await apiPost(`/api/leads/${contact.id}/whatsapp`, { templateId, appointmentId: appointment?.id });
      setNotice({ ok: true, text: `✓ נשלח בוואטסאפ: ${template.name}` });
    } catch (err) {
      if (err instanceof ApiError && err.code === "duplicate") {
        setNotice({ ok: true, text: "ההודעה כבר נשלחה ללקוח לפני רגע — לא שלחתי שוב." });
        return;
      }
      setNotice({ ok: false, text: `השליחה האוטומטית נכשלה (${err instanceof ApiError ? err.message : "שגיאה"}) — אפשר לשלוח ידנית` });
      setComposer({ templateId, appointment });
    }
  }

  async function noAnswer({ moved = false } = {}) {
    // The message follows the status marked on the lead — never a sequence that
    // advances by itself: marked "no answer 1" → message 1, again → message 1
    // again. Moving on to 2 is the agent changing the status. With no such
    // status yet, it starts at 1. noAnswerCount only counts the tries.
    const markedStatus = contact.handlingStatus && NO_ANSWER_STATUS.test(contact.handlingStatus) ? contact.handlingStatus : undefined;
    const level = Number(markedStatus?.match(/\d/)?.[0] ?? 1);
    const attempt = contact.noAnswerCount + 1;
    await updateContact(contact.id, { noAnswerCount: attempt });
    await addNote(contact.id, `📵 ללא מענה — ${markedStatus ?? "ללא מענה 1"} (ניסיון ${attempt})${agentName ? ` · ${agentName}` : ""}`);
    const movedNow = moved || (await moveTo(STAGE_FOR.noAnswer, true));
    // Set (or re-set) the marked status — an automation on it sends the message.
    const statusName = markedStatus ?? leadStatuses.find((st) => st.name === "ללא מענה 1")?.name;
    if (statusName) await setHandlingStatus(contact.id, statusName);
    // Either the new status or the "no answer" stage the deal just entered may have an automation that sends.
    const automated =
      (statusName &&
        automations.some((a) => a.active && a.trigger.type === "status_changed" && a.trigger.status === statusName && a.steps.some((st) => st.type === "send_message"))) ||
      (movedNow && stageAutomated(STAGE_FOR.noAnswer));
    if (automated) {
      setNotice({ ok: true, text: statusName ? `הסטטוס עודכן ל"${statusName}" — ${sentNotice(statusAutomation(statusName), "ההודעה נשלחת באוטומציה")}` : `הליד עבר לשלב "ללא מענה" — ${sentNotice(stageAutomation(STAGE_FOR.noAnswer), "ההודעה נשלחת באוטומציה")}` });
      return;
    }
    await deliver(templateForStatus(statusName, level));
  }

  // The agent picked a "no answer N" status on a lead that already sits in the
  // "no answer" stage: send that status's message, with no need to move the lead
  // out and back into the stage. (The status itself is already saved.)
  async function sendForStatus(statusName: string) {
    const level = Number(statusName.match(/\d/)?.[0] ?? 1);
    const attempt = contact.noAnswerCount + 1;
    await updateContact(contact.id, { noAnswerCount: attempt });
    await addNote(contact.id, `📵 ללא מענה — ${statusName} (ניסיון ${attempt})${agentName ? ` · ${agentName}` : ""}`);
    const automated = automations.some((a) => a.active && a.trigger.type === "status_changed" && a.trigger.status === statusName && a.steps.some((st) => st.type === "send_message"));
    if (automated) {
      setNotice({ ok: true, text: `הסטטוס עודכן ל"${statusName}" — ${sentNotice(statusAutomation(statusName), "ההודעה נשלחת באוטומציה")}` });
      return;
    }
    await deliver(templateForStatus(statusName, level));
  }

  async function afterMeeting({ moved = false } = {}) {
    if ((moved || (await moveTo(STAGE_FOR.afterMeeting))) && stageAutomated(STAGE_FOR.afterMeeting)) {
      setNotice({ ok: true, text: `הליד עבר ל"אחרי פגישה" — ${sentNotice(stageAutomation(STAGE_FOR.afterMeeting), "ההודעה נשלחת באוטומציה")}` });
      return;
    }
    await deliver(templateFor("after_meeting"));
  }

  // Opens the meeting form; once scheduled, the confirmation goes out.
  function startMeeting({ moved = false } = {}) {
    setScheduling({ moved });
  }

  const overlays = (
    <>
      {scheduling && (
        <MeetingSheet
          contact={contact}
          autoSend={autoSend}
          onClose={() => setScheduling(null)}
          onScheduled={async (appointment, online) => {
            const moved = scheduling.moved;
            setScheduling(null);
            // Automations send from the agent's WhatsApp or the business number.
            // Moved into the stage before the meeting existed: its automation was held back until now.
            if (moved) await runStageAutomations(contact.id);
            if ((moved || (await moveTo(STAGE_FOR.meeting))) && stageAutomated(STAGE_FOR.meeting)) {
              setNotice({ ok: true, text: `הפגישה נקבעה — ${sentNotice(stageAutomation(STAGE_FOR.meeting), "אישור הפגישה נשלח באוטומציה")}` });
              return;
            }
            await deliver(templateFor(online ? "meeting_online" : "meeting_office"), appointment);
          }}
        />
      )}
      {composer && (
        <WhatsAppSheet contact={contact} appointment={composer.appointment} templateId={composer.templateId} onClose={() => setComposer(null)} />
      )}
    </>
  );

  return { noAnswer, sendForStatus, afterMeeting, startMeeting, notice, overlays, busy: Boolean(scheduling || composer) };
}
