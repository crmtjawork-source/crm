"use client";

import { useStore } from "@/lib/store";
import { WhatsAppSheet } from "./WhatsAppSheet";

// An automation that asks before sending: its message opens here, ready to read, edit and send
// (or close to skip). One at a time, in the order the leads were moved.
export function AutomationDraft() {
  const { pendingDrafts, contacts, dismissDraft } = useStore();
  const draft = pendingDrafts[0];
  const contact = draft ? contacts.find((c) => c.id === draft.contactId) : undefined;
  if (!draft) return null;
  if (!contact) {
    // The lead is gone — drop the draft.
    queueMicrotask(dismissDraft);
    return null;
  }
  return <WhatsAppSheet key={`${draft.contactId}-${draft.automationName}-${pendingDrafts.length}`} contact={contact} templateId={draft.templateId} initialText={draft.text} onClose={dismissDraft} onOpened={dismissDraft} />;
}
