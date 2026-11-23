"use client";

import { useState } from "react";
import { optionColor, type FieldValue as Value } from "@/lib/objects";
import type { ObjectField } from "@/lib/types";

// A record's status (its stage field) as a coloured pill that doubles as the control to change it:
// click, pick from the list. Same behaviour as the status pill on leads.
export function StatusPill({ field, value, onChange, large }: { field: ObjectField; value: Value; onChange: (value: string) => Promise<void> | void; large?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = value === null || value === undefined ? "" : String(value);
  const color = current ? optionColor(field, current) : "#94a3b8";
  if (!field.options.length) return null;
  return (
    <span
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`on-tint-text relative inline-flex items-center gap-1 rounded-full ps-2 pe-1 py-0.5 whitespace-nowrap font-medium ${large ? "text-sm" : "text-xs"} ${busy ? "opacity-60" : ""}`}
      style={{ backgroundColor: `${color}22`, "--c": color } as React.CSSProperties}
      title={error || undefined}
    >
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
      <select
        value={current}
        aria-label={field.label}
        disabled={busy}
        onChange={async (e) => {
          setError("");
          setBusy(true);
          try {
            await onChange(e.target.value);
          } catch (err) {
            const msg = (err as { message?: string } | null)?.message || "השינוי נכשל";
            setError(msg.startsWith("stage_gate:") ? "חסר משהו כדי לעבור לסטטוס הזה" : msg);
          } finally {
            setBusy(false);
          }
        }}
        className={`appearance-none bg-transparent outline-none cursor-pointer pe-1 py-0.5 font-medium ${large ? "text-sm" : "text-xs"}`}
      >
        {!current && <option value="">ללא סטטוס</option>}
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error && <span className="text-[11px] text-red-500 font-normal">{error}</span>}
    </span>
  );
}
