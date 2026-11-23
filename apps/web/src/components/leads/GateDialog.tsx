"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { Sheet } from "@/components/ui/Sheet";
import { onGateBlock, setGateCheck, setRecordGateCheck, uploadGateFiles, uploadRecordGateFiles, type GateBlock, type MissingGate } from "@/lib/gates";

// Opens whenever a move between stages is refused because requirements are
// missing: lists them in Hebrew, lets the agent tick / upload right here, and
// completes the move by itself once nothing is missing. Works for pipeline
// deals and for records (e.g. clients).
export function GateDialog() {
  const [block, setBlock] = useState<GateBlock | null>(null);
  useEffect(() => onGateBlock(setBlock), []);
  if (!block) return null;
  return <GateSheet block={block} onClose={() => setBlock(null)} />;
}

function GateSheet({ block, onClose }: { block: GateBlock; onClose: () => void }) {
  const { orgId } = useStore();
  const [missing, setMissing] = useState<MissingGate[]>(block.missing);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const moving = useRef(false);
  const record = block.scope === "record";

  const refresh = useCallback(async () => {
    const m = await block.recheck();
    setMissing(m);
    if (!m.length && !moving.current) {
      moving.current = true;
      if (await block.proceed()) onClose();
      else moving.current = false;
    }
  }, [block, onClose]);

  return (
    <Sheet title={`לפני שמעבירים את ${block.title} ל"${block.targetName}"`} onClose={onClose}>
      <p className="text-sm text-neutral-500 mb-3 leading-relaxed">כדי לעבור לשלב הזה צריך להשלים:</p>
      <ul className="space-y-2">
        {missing.map((m) => (
          <li key={m.gateId} className="flex items-center gap-2 rounded-lg border border-amber-300/60 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800/50 px-3 py-2.5 text-sm">
            <span className="flex-1 font-medium">{m.kind === "file" ? `📎 ${m.label}` : `☐ ${m.label}`}</span>
            {m.kind === "check" ? (
              <button
                disabled={busy === m.gateId}
                onClick={async () => {
                  setBusy(m.gateId);
                  await (record ? setRecordGateCheck : setGateCheck)(orgId, block.subjectId, m.gateId, true);
                  await refresh();
                  setBusy("");
                }}
                className="text-xs px-2.5 py-1 rounded-lg bg-tint text-white disabled:opacity-50"
              >
                סימון כבוצע
              </button>
            ) : (
              <label className="text-xs px-2.5 py-1 rounded-lg bg-tint text-white cursor-pointer">
                {busy === m.gateId ? "מעלה…" : "העלאת קובץ"}
                <input
                  type="file"
                  multiple
                  className="hidden"
                  disabled={busy === m.gateId}
                  onChange={async (e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (!files.length) return;
                    setBusy(m.gateId);
                    setError(await (record ? uploadRecordGateFiles : uploadGateFiles)(orgId, block.subjectId, m.gateId, files));
                    await refresh();
                    setBusy("");
                  }}
                />
              </label>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="text-xs text-red-500 mt-2">{error}</p>}
      <p className="text-xs text-neutral-400 mt-3">אחרי שהכול מושלם, המעבר מתבצע אוטומטית.</p>
    </Sheet>
  );
}
