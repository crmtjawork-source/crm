"use client";

import { useState } from "react";
import { useStore } from "@/lib/store";
import { optionLabel, stageField } from "@/lib/objects";
import { setRecordGateCheck, uploadRecordGateFiles, useRecordGateState, useRecordGates } from "@/lib/gates";
import type { CrmRecord, ObjectType } from "@/lib/types";

// The requirements of the stage a record is in (items to tick, documents to
// upload) — they appear as soon as the record enters the stage, on the record
// page and on the lead card, and must be done before it moves on.
export function RecordRequirements({ record, type }: { record: CrmRecord; type: ObjectType }) {
  const { orgId } = useStore();
  const { gates } = useRecordGates(type.id);
  const { checked, fileNames } = useRecordGateState(record.id);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const stage = stageField(type);
  const current = stage ? String(record.data[stage.key] ?? "") : "";
  const mine = gates.filter((g) => g.direction === "leave" && g.stageValue === current);
  if (!stage || !mine.length) return null;
  const done = mine.filter((g) => (g.kind === "check" ? checked.has(g.id) : fileNames.has(g.id))).length;

  return (
    <section className="rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm p-3 mb-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold">
          {record.title ? `${record.title} · ` : ""}דרישות בשלב &quot;{optionLabel(stage, current)}&quot;
        </h2>
        <span className={`text-xs ${done === mine.length ? "text-emerald-600" : "text-neutral-500"}`}>
          {done}/{mine.length} הושלמו
        </span>
      </div>
      <ul className="space-y-1.5">
        {mine.map((g) => {
          const files = fileNames.get(g.id);
          return (
            <li key={g.id} className="flex items-center gap-2 text-sm rounded-md bg-neutral-50 dark:bg-neutral-800/50 px-2.5 py-2">
              {g.kind === "check" ? (
                <label className="flex items-center gap-2 flex-1 cursor-pointer">
                  <input type="checkbox" checked={checked.has(g.id)} onChange={(e) => void setRecordGateCheck(orgId, record.id, g.id, e.target.checked)} />
                  <span className={checked.has(g.id) ? "line-through text-neutral-400" : ""}>{g.label}</span>
                </label>
              ) : (
                <>
                  <span className="flex-1">
                    {files ? "✅" : "📎"} {g.label}
                    {files && <span className="text-xs text-neutral-400"> · {files.length} קבצים</span>}
                  </span>
                  <label className="text-xs px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 cursor-pointer">
                    {busy === g.id ? "מעלה…" : files ? "+ עוד" : "העלאה"}
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      disabled={busy === g.id}
                      onChange={async (e) => {
                        const list = Array.from(e.target.files ?? []);
                        e.target.value = "";
                        if (!list.length) return;
                        setBusy(g.id);
                        setError(await uploadRecordGateFiles(orgId, record.id, g.id, list));
                        setBusy("");
                      }}
                    />
                  </label>
                </>
              )}
              <span className="text-[11px] text-neutral-400 shrink-0">{g.targetValue ? `נדרש למעבר ל"${optionLabel(stage, g.targetValue)}"` : "נדרש לפני המעבר הבא"}</span>
            </li>
          );
        })}
      </ul>
      {error && <p className="text-xs text-red-500 mt-2">{error}</p>}
    </section>
  );
}
