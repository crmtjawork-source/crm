"use client";

import Link from "next/link";
import { useStore } from "@/lib/store";
import { canSeeHref, effectiveRole } from "@/lib/permissions";
import { stageField } from "@/lib/objects";
import { useRecords } from "@/lib/useRecords";
import { usePayments } from "@/components/payments/usePayments";
import { fmtMoney, localDay, sumAmounts } from "@/lib/payments";
import type { ObjectType } from "@/lib/types";

const card = "rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm";

// The dashboard's operations half: every table that has a status (clients,
// properties…) with how many records stand in each one, and the payments ahead.
export function OperationsSummary() {
  const { objectTypes, members, currentMemberId, roles } = useStore();
  const role = effectiveRole(members.find((m) => m.id === currentMemberId), roles);
  const types = objectTypes.filter((t) => canSeeHref(role, `/o/${t.id}`) && (stageField(t)?.options.length ?? 0) > 0);
  const payments = canSeeHref(role, "/payments");
  if (!types.length && !payments) return null;
  return (
    <section className="mb-6">
      <h2 className="text-lg font-bold mb-3">תפעול</h2>
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        {types.map((t) => (
          <TypeStatus key={t.id} type={t} />
        ))}
        {payments && <PaymentsSummary />}
      </div>
    </section>
  );
}

function TypeStatus({ type }: { type: ObjectType }) {
  const { records } = useRecords(type);
  const stage = stageField(type)!;
  const known = new Set(stage.options.map((o) => o.value));
  const counts = new Map<string, number>();
  for (const r of records ?? []) {
    const v = String(r.data[stage.key] ?? "");
    const key = known.has(v) ? v : "";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rows = stage.options.map((o) => ({ value: o.value, label: o.label, color: o.color ?? "#8e8e93", count: counts.get(o.value) ?? 0 }));
  const max = Math.max(1, ...rows.map((r) => r.count));
  const none = counts.get("") ?? 0;
  return (
    <section className={`${card} p-5`}>
      <div className="flex items-baseline justify-between mb-4">
        <h3 className="text-sm font-semibold text-neutral-500">
          {type.icon ? `${type.icon} ` : ""}
          {type.name}: כמה בכל סטטוס
        </h3>
        <Link href={`/o/${type.id}`} className="text-sm font-bold tabular-nums hover:underline">
          {records ? `סה״כ ${records.length.toLocaleString("he-IL")}` : "טוען…"}
        </Link>
      </div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.value}>
            <Link href={`/o/${type.id}?status=${encodeURIComponent(r.value)}`} className="group block">
              <span className="flex items-baseline justify-between text-sm mb-1">
                <span className="font-medium group-hover:underline">{r.label}</span>
                <span className="text-neutral-500 tabular-nums">{r.count}</span>
              </span>
              <span className="block h-2 rounded-full bg-black/[.06] dark:bg-white/10 overflow-hidden">
                <span className="block h-full rounded-full" style={{ width: `${(r.count / max) * 100}%`, backgroundColor: r.color, minWidth: r.count ? 6 : 0 }} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {none > 0 && <p className="mt-3 text-xs text-neutral-400">{none === 1 ? "רשומה אחת בלי סטטוס" : `${none} רשומות בלי סטטוס`}</p>}
    </section>
  );
}

function PaymentsSummary() {
  const { schedules, loading } = usePayments();
  const today = localDay();
  const in30 = localDay(new Date(new Date(`${today}T12:00:00`).getTime() + 30 * 86400000));
  const unpaid = schedules.filter((s) => s.status === "active").flatMap((s) => s.items).filter((i) => !i.paid);
  const overdue = unpaid.filter((i) => i.dueDate && i.dueDate < today);
  const next = unpaid.filter((i) => i.dueDate && i.dueDate >= today && i.dueDate <= in30);
  const line = (label: string, items: typeof unpaid, tone = "") => (
    <li className="flex items-baseline justify-between text-sm">
      <span className="font-medium">{label}</span>
      <span className="tabular-nums">
        <span className={`font-bold ${tone}`}>{fmtMoney(sumAmounts(items))}</span> <span className="text-neutral-400">· {items.length}</span>
      </span>
    </li>
  );
  return (
    <section className={`${card} p-5`}>
      <div className="flex items-baseline justify-between mb-4">
        <h3 className="text-sm font-semibold text-neutral-500">תשלומים של לקוחות</h3>
        <Link href="/payments" className="text-xs text-tint hover:underline">
          ללוח התשלומים
        </Link>
      </div>
      {loading ? (
        <p className="text-sm text-neutral-400">טוען…</p>
      ) : schedules.length === 0 ? (
        <p className="text-sm text-neutral-500">עוד לא הוזן לוח תשלומים לאף לקוח.</p>
      ) : (
        <ul className="space-y-3">
          {line("באיחור", overdue, overdue.length ? "text-red-500" : "")}
          {line("ב-30 הימים הקרובים", next)}
          {line("סה״כ עוד לא שולם", unpaid)}
        </ul>
      )}
    </section>
  );
}
