"use client";

import { useState } from "react";
import { useStore } from "@/lib/store";
import { stageField } from "@/lib/objects";
import { useRecordGates, type GateDirection, type GateKind } from "@/lib/gates";
import type { ObjectType } from "@/lib/types";

const input = "px-2 py-1 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent";

// Requirements for moving a record between the stages of its stage field.
export function RecordGatesEditor({ type }: { type: ObjectType }) {
  const { orgId } = useStore();
  const { gates, add, remove } = useRecordGates(type.id);
  const stage = stageField(type);
  const [stageValue, setStageValue] = useState("");
  const [kind, setKind] = useState<GateKind>("check");
  const [direction, setDirection] = useState<GateDirection>("leave");
  const [target, setTarget] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  if (!stage) return null;
  const nameOf = (v?: string) => stage.options.find((o) => o.value === v)?.label ?? v;
  const sv = stageValue || stage.options[0]?.value || "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !sv) return;
    setError(await add(orgId, { stageValue: sv, direction, targetValue: direction === "leave" && target ? target : undefined, kind, label: label.trim() }));
    setLabel("");
  }

  return (
    <div className="text-sm">
      <h3 className="font-semibold mb-1">דרישות מעבר בין שלבים</h3>
      <p className="text-xs text-neutral-500 mb-2 leading-relaxed">פריטים לסימון או מסמכים להעלאה שחייבים להתקיים לפני שרשומה עוברת בין שלבים. הם מופיעים בכרטיס הרשומה (ובכרטיס הליד) מרגע שהיא נכנסת לשלב.</p>
      {gates.length === 0 ? (
        <p className="text-xs text-neutral-400 mb-2">אין דרישות.</p>
      ) : (
        <ul className="rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm divide-y divide-neutral-100 dark:divide-neutral-900 mb-2">
          {gates.map((g) => (
            <li key={g.id} className="flex items-center gap-2 px-3 py-2 text-xs">
              <span>{g.kind === "file" ? "📎" : "☑"}</span>
              <span className="font-medium">{g.label}</span>
              <span className="text-neutral-500">
                בשלב &quot;{nameOf(g.stageValue)}&quot; ·{" "}
                {g.direction === "enter" ? "חובה לפני כניסה לשלב" : g.targetValue ? `חובה לפני מעבר ל"${nameOf(g.targetValue)}"` : "חובה לפני מעבר קדימה"}
              </span>
              <button onClick={() => void remove(g.id)} className="ms-auto text-neutral-300 hover:text-red-500" aria-label="הסרת דרישה">
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="flex flex-wrap items-center gap-1.5">
        <select value={sv} onChange={(e) => setStageValue(e.target.value)} className={input} aria-label="שלב">
          {stage.options.map((o) => (
            <option key={o.value} value={o.value}>
              בשלב: {o.label}
            </option>
          ))}
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value as GateKind)} className={input}>
          <option value="check">פריט לסימון</option>
          <option value="file">מסמך להעלאה</option>
        </select>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={kind === "file" ? "סוג מסמך (למשל: תעודות זהות)" : "שם הפריט (למשל: שמאות)"} className={`${input} flex-1 min-w-40`} />
        <select value={direction} onChange={(e) => setDirection(e.target.value as GateDirection)} className={input}>
          <option value="leave">לפני יציאה מהשלב</option>
          <option value="enter">לפני כניסה לשלב</option>
        </select>
        {direction === "leave" && (
          <select value={target} onChange={(e) => setTarget(e.target.value)} className={input}>
            <option value="">לכל מעבר קדימה</option>
            {stage.options
              .filter((o) => o.value !== sv)
              .map((o) => (
                <option key={o.value} value={o.value}>
                  רק למעבר ל: {o.label}
                </option>
              ))}
          </select>
        )}
        <button type="submit" className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800">
          + הוספה
        </button>
      </form>
      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
    </div>
  );
}
