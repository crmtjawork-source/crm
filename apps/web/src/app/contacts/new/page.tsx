"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { BackLink } from "@/components/BackLink";

export default function NewContactPage() {
  const router = useRouter();
  const { addContact, automations } = useStore();
  // Only offered when the business has an active "new lead" automation to skip.
  const hasNewLeadAutomation = automations.some((a) => a.active && a.trigger.type === "new_contact");
  const [runAutomations, setRunAutomations] = useState(true);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return; // a double click must not create the lead twice
    setBusy(true);
    try {
      const contact = await addContact({
        name: name.trim(),
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        source: source.trim() || undefined,
        runAutomations: hasNewLeadAutomation ? runAutomations : undefined,
      });
      router.push(`/contacts/${contact.id}`);
    } catch (err) {
      setBusy(false);
      throw err;
    }
  }

  return (
    <div className="p-6 max-w-md">
      <BackLink fallback="/contacts" />
      <h1 className="text-xl font-bold mb-6">ליד חדש</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="שם" value={name} onChange={setName} required autoFocus />
        <Field label="טלפון" value={phone} onChange={setPhone} dir="ltr" />
        <Field label="אימייל" value={email} onChange={setEmail} dir="ltr" />
        <Field label="מקור" value={source} onChange={setSource} placeholder="פייסבוק, אתר, הפניה…" />
        {hasNewLeadAutomation && (
          <label className="flex items-start gap-2 text-sm text-neutral-600 dark:text-neutral-300">
            <input type="checkbox" checked={runAutomations} onChange={(e) => setRunAutomations(e.target.checked)} className="mt-1" />
            <span>
              להפעיל את אוטומציית &quot;ליד חדש&quot; על הליד הזה
              <span className="block text-xs text-neutral-400">בלי סימון, לא תישלח הודעת פתיחה ולא ירוצו שאר הפעולות של האוטומציה.</span>
            </span>
          </label>
        )}
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-md bg-tint text-white text-sm font-medium disabled:opacity-50"
        >
          {busy ? "שומר…" : "שמירה"}
        </button>
      </form>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
  dir,
  placeholder,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  dir?: "ltr" | "rtl";
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return (
    <label className="block">
      <span className="block text-sm text-neutral-500 mb-1">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        dir={dir}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className="w-full px-3 py-2 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
      />
    </label>
  );
}
