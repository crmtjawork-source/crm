"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useStore } from "@/lib/store";
import { apiGet } from "@/lib/api";
import { supabase } from "@/lib/supabaseClient";
import { normalizePhone } from "@/lib/phone";
import { mapRecord } from "@/lib/useRecords";
import type { Contact, CrmRecord } from "@/lib/types";
import { LeadPanel } from "@/components/inbox/LeadPanel";

type Found = { phone: string; lead?: Contact; records: { typeId: string; typeLabel: string; record: CrmRecord }[] };

// Next to a group chat: which participants are already known to the CRM — leads (their full card, as in a
// private chat) or records such as clients (a link to the card). No setup: it matches participants by phone.
export function GroupMembersPanel({ conversationId }: { conversationId: string }) {
  const { contacts, objectTypes, orgId } = useStore();
  const [phones, setPhones] = useState<string[] | null>(null);
  const [meta, setMeta] = useState<{ unresolved: number; gateway: string } | null>(null);
  const [recordHits, setRecordHits] = useState<Map<string, Found["records"]>>(new Map());
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    setPhones(null);
    setError("");
    apiGet<{ phones: string[]; unresolved: number; gateway: string }>(`/api/wa-groups/participants?conversationId=${conversationId}`)
      .then((r) => {
        if (!live) return;
        setPhones(r.phones);
        setMeta({ unresolved: r.unresolved, gateway: r.gateway });
      })
      .catch(() => live && setError("לא הצלחנו לקרוא את משתתפי הקבוצה"));
    return () => {
      live = false;
    };
  }, [conversationId]);

  const leadByPhone = useMemo(() => {
    const m = new Map<string, Contact>();
    for (const c of contacts) {
      const p = normalizePhone(c.phone);
      if (p && !m.has(p)) m.set(p, c);
    }
    return m;
  }, [contacts]);

  // Records (clients, owners…) whose phone field matches a participant. Runs as the user, so permissions apply.
  useEffect(() => {
    if (!phones?.length || !orgId) return;
    let live = true;
    (async () => {
      const hits = new Map<string, Found["records"]>();
      const variants = (p: string) => [p, ...(p.startsWith("972") ? [`0${p.slice(3)}`, `+${p}`] : [])];
      for (const t of objectTypes) {
        for (const f of t.fields.filter((x) => x.type === "phone")) {
          for (let i = 0; i < phones.length; i += 80) {
            const chunk = phones.slice(i, i + 80);
            const { data } = await supabase.from("records").select("*").eq("object_type_id", t.id).in(`data->>${f.key}`, chunk.flatMap(variants));
            for (const row of data ?? []) {
              const rec = mapRecord(row);
              const p = normalizePhone(String((rec.data ?? {})[f.key] ?? ""));
              if (!p) continue;
              const list = hits.get(p) ?? [];
              if (!list.some((x) => x.record.id === rec.id)) list.push({ typeId: t.id, typeLabel: t.singular, record: rec });
              hits.set(p, list);
            }
          }
        }
      }
      if (live) setRecordHits(hits);
    })();
    return () => {
      live = false;
    };
  }, [phones, objectTypes, orgId]);

  const found: Found[] = useMemo(() => {
    const out: Found[] = [];
    for (const phone of phones ?? []) {
      const lead = leadByPhone.get(phone);
      const records = recordHits.get(phone) ?? [];
      if (lead || records.length) out.push({ phone, lead, records });
    }
    return out;
  }, [phones, leadByPhone, recordHits]);

  return (
    <div className="space-y-3">
      <div>
        <p className="font-semibold">משתתפים מוכרים בקבוצה</p>
        <p className="text-xs text-neutral-500 mt-0.5">
          {phones === null && !error ? "טוען…" : error ? error : `${found.length} מתוך ${phones?.length ?? 0} משתתפים מוכרים במערכת`}
        </p>
      </div>
      {meta && meta.gateway !== "ok" && !error && (
        <p className="text-xs text-amber-600 dark:text-amber-400">{meta.gateway === "failed" ? "קריאת רשימת המשתתפים מהוואטסאפ נכשלה." : "הוואטסאפ של הקבוצה לא מחובר."} מוצגים רק מי שכתב בקבוצה.</p>
      )}
      {meta && meta.unresolved > 0 && <p className="text-[11px] text-neutral-400">{meta.unresolved} משתתפים מזוהים רק במזהה פנימי של וואטסאפ (בלי מספר), ולכן לא ניתן לזהות אותם.</p>}
      {phones !== null && !error && found.length === 0 && <p className="text-xs text-neutral-400">אף אחד מהמשתתפים עוד לא ליד או לקוח במערכת.</p>}
      <ul className="space-y-2">
        {found.map((f) => {
          const name = f.lead?.name || f.records[0]?.record.title || f.phone;
          const expanded = open === f.phone;
          return (
            <li key={f.phone} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
              <button onClick={() => setOpen(expanded ? null : f.phone)} className="w-full flex items-center gap-2 px-3 py-2 text-start">
                <span className="font-medium text-sm truncate">{name}</span>
                <span className="ms-auto flex gap-1 shrink-0">
                  {f.lead && <span className="text-[11px] px-1.5 rounded-full bg-sky-500/10 text-sky-600">ליד</span>}
                  {f.records.map((r) => (
                    <span key={r.record.id} className="text-[11px] px-1.5 rounded-full bg-emerald-500/10 text-emerald-600">
                      {r.typeLabel}
                    </span>
                  ))}
                </span>
              </button>
              {expanded && (
                <div className="px-3 pb-3 space-y-3 border-t border-neutral-100 dark:border-neutral-800 pt-3">
                  {f.records.map((r) => (
                    <div key={r.record.id} className="flex items-center gap-2 text-sm">
                      <span className="text-neutral-500">{r.typeLabel}:</span>
                      <Link href={`/o/${r.typeId}/${r.record.id}`} className="font-medium text-sky-600 dark:text-sky-400 hover:underline truncate">
                        {r.record.title || "פתיחת הכרטיס"}
                      </Link>
                    </div>
                  ))}
                  {f.lead && <LeadPanel contact={f.lead} />}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
