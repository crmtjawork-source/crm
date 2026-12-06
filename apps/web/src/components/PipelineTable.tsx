"use client";

import { confirmAction } from "@/lib/confirm";
import { useState } from "react";
import Link from "next/link";
import type { Opportunity, OpportunityStatus, Pipeline } from "@/lib/types";
import { useStore } from "@/lib/store";
import { useStageMovePrompt } from "@/components/leads/StageMovePrompt";
import { colorAt } from "@/components/ui/ColorChip";
import { needsAssignment } from "@/components/leads/OwnerSelect";
import { setLeadNav } from "@/lib/leadNav";
import { BulkBar } from "@/components/leads/BulkBar";
import { EditLeadSheet } from "@/components/leads/EditLeadSheet";
import { ColumnPicker } from "@/components/ColumnPicker";
import { buildLeadCols, formatEntered, useColumnPrefs, type LeadCol } from "@/lib/leadColumns";

const OUTCOME_LABEL: Record<OpportunityStatus, string> = { open: "פתוחה", won: "נסגרה", lost: "לא נסגרה עסקה", abandoned: "בוטלה" };
const OUTCOME_CLASS: Record<OpportunityStatus, string> = {
  open: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  won: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  lost: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  abandoned: "bg-neutral-500/15 text-neutral-600 dark:text-neutral-300",
};

// `status`: which deals to list. While searching, every outcome is included so any lead ever can be found.
export function PipelineTable({ pipeline, search = "", filter, status = "open" }: { pipeline: Pipeline; search?: string; filter?: (o: Opportunity) => boolean; status?: OpportunityStatus | "all" }) {
  const { opportunities, contacts, moveOpportunity, setOpportunityStatus, deleteOpportunity, members, currentMemberId, leadFields, campaigns } = useStore();
  const stagePrompt = useStageMovePrompt();
  const canDelete = members.find((m) => m.id === currentMemberId)?.role !== "agent";
  const needle = search.trim().toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const flagged = new Set(contacts.filter(needsAssignment).map((c) => c.id));
  const unassignedFirst = (a: Opportunity, b: Opportunity) => Number(flagged.has(b.contactId)) - Number(flagged.has(a.contactId));
  const shown: OpportunityStatus | "all" = needle ? "all" : status;
  const rows = opportunities
    .filter((o) => o.pipelineId === pipeline.id && (shown === "all" || o.status === shown))
    .filter((o) => {
      if (!needle && filter && !filter(o)) return false; // searching beats filtering
      if (!needle) return true;
      const c = contacts.find((x) => x.id === o.contactId);
      return (c?.name ?? "").toLowerCase().includes(needle) || (digits.length >= 3 && (c?.phone ?? "").replace(/\D/g, "").includes(digits));
    })
    .sort((a, b) => unassignedFirst(a, b) || b.stageChangedAt.localeCompare(a.stageChangedAt));
  const dealGroup = "פרטי העסקה";
  const catalog = buildLeadCols({
    leadFields,
    campaigns,
    extra: [
      {
        id: "stage",
        label: "שלב",
        group: dealGroup,
        mobile: true,
        nowrap: true,
        // Same coloured pill as on the leads list — here it's also the control that moves the deal.
        cell: (_c, o) => {
          if (!o) return null;
          const i = pipeline.stages.findIndex((st) => st.id === o.stageId);
          const color = colorAt(pipeline.stages[i]?.color, i);
          if (o.status !== "open") {
            return (
              <span className="on-tint-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs" style={{ backgroundColor: `${color}1f`, "--c": color } as React.CSSProperties}>
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                {pipeline.stages[i]?.name ?? "—"}
              </span>
            );
          }
          return (
            <span className="on-tint-text relative inline-flex items-center gap-1 rounded-full ps-2 pe-1 py-0.5 text-xs" style={{ backgroundColor: `${color}1f`, "--c": color } as React.CSSProperties}>
              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
              <select
                value={o.stageId}
                aria-label="שלב"
                onChange={(e) => {
                  const to = e.target.value;
                  void moveOpportunity(o.id, to).then((ok) => ok && stagePrompt.afterMove(o.id, to));
                }}
                className="appearance-none bg-transparent outline-none cursor-pointer pe-1 py-0.5 text-xs"
              >
                {pipeline.stages.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </span>
          );
        },
      },
      { id: "outcome", label: "תוצאה", group: dealGroup, mobile: true, nowrap: true, cell: (_c, o) => (o ? <span className={`rounded-full px-2 py-0.5 text-xs ${OUTCOME_CLASS[o.status]}`}>{OUTCOME_LABEL[o.status]}</span> : null) },
      { id: "value", label: "שווי", group: dealGroup, mobile: true, cell: (_c, o) => (o && o.value > 0 ? <span className="text-neutral-600 dark:text-neutral-400">₪{o.value.toLocaleString("he-IL")}</span> : <span className="text-neutral-400">—</span>) },
      { id: "lostReason", label: "סיבת אי-סגירה", group: dealGroup, cell: (_c, o) => (o?.lostReason ? <span className="text-neutral-600 dark:text-neutral-400">{o.lostReason}</span> : <span className="text-neutral-400">—</span>) },
      { id: "dealCreated", label: "נפתחה ב", group: dealGroup, nowrap: true, cell: (_c, o) => (o ? <span dir="ltr" className="text-neutral-600 dark:text-neutral-400">{formatEntered(o.createdAt)}</span> : null) },
      { id: "stageChangedAt", label: "עברה שלב ב", group: dealGroup, nowrap: true, cell: (_c, o) => (o ? <span dir="ltr" className="text-neutral-600 dark:text-neutral-400">{formatEntered(o.stageChangedAt)}</span> : null) },
    ] satisfies LeadCol[],
  });
  const ended = status !== "open";
  const colPrefs = useColumnPrefs(ended ? `pipeline:${pipeline.id}:ended` : `pipeline:${pipeline.id}`, catalog, ended ? ["phone", "outcome", "lostReason", "stageChangedAt", "owner", "handlingStatus", "value"] : ["phone", "stage", "handlingStatus", "createdAt", "owner", "tags", "value"]);
  const colSpan = colPrefs.columns.length + 3;
  const [editingId, setEditingId] = useState<string | null>(null);
  // Thousands of ended deals: draw a page at a time (the open list stays whole, as before).
  const [limit, setLimit] = useState(300);
  const visible = shown === "open" ? rows : rows.slice(0, limit);
  const [selected, setSelected] = useState<Set<string>>(new Set()); // lead ids
  // Back to work: the deal is open again, in the follow-up stage when the pipeline has one.
  async function reopen(o: Opportunity) {
    const followUp = pipeline.stages.find((st) => st.name.includes("פולו"));
    await setOpportunityStatus(o.id, "open");
    if (followUp && followUp.id !== o.stageId) await moveOpportunity(o.id, followUp.id, { quiet: true });
  }
  const hasOpenDeal = (contactId: string) => opportunities.some((x) => x.contactId === contactId && x.pipelineId === pipeline.id && x.status === "open");
  async function handleDelete(id: string) {
    if ((await confirmAction("למחוק את ההזדמנות הזו?"))) deleteOpportunity(id);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm text-neutral-500">
          {rows.length.toLocaleString("he-IL")} {needle || shown === "all" ? "עסקאות מכל תוצאה" : { open: "עסקאות פתוחות", lost: "עסקאות שלא נסגרו", won: "עסקאות שנסגרו", abandoned: "עסקאות שבוטלו" }[shown]}
        </span>
        <ColumnPicker catalog={catalog} ids={colPrefs.ids} onChange={colPrefs.setIds} onReset={colPrefs.reset} isDefault={colPrefs.isDefault} fixed="ליד" />
      </div>
      <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm overflow-hidden overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-neutral-50 dark:bg-white/5 text-neutral-500 text-xs">
          <tr>
            <th className="px-3 py-2 w-8">
              <input
                type="checkbox"
                aria-label="בחירת כל השורות המוצגות"
                checked={rows.length > 0 && rows.every((o) => selected.has(o.contactId))}
                onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((o) => o.contactId)) : new Set())}
              />
            </th>
            <th className="text-start px-4 py-2.5 font-semibold">ליד</th>
            {colPrefs.columns.map((col) => (
              <th key={col.id} className={`text-start px-4 py-2.5 font-semibold ${col.mobile ? "" : "hidden md:table-cell"}`}>
                {col.label}
              </th>
            ))}
            <th className="text-start px-4 py-2.5 font-semibold"></th>
          </tr>
        </thead>
        <tbody>
          {visible.map((o) => {
            const lead = contacts.find((x) => x.id === o.contactId);
            return (
              <tr key={o.id} className={`border-t border-neutral-200 dark:border-neutral-800 group ${lead && needsAssignment(lead) ? "bg-amber-50/70 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/30" : "hover:bg-neutral-50 dark:hover:bg-neutral-900"}`}>
                <td className="px-3 py-3 w-8">
                  <input type="checkbox" aria-label="בחירת שורה" checked={selected.has(o.contactId)} onChange={() => setSelected((prev) => { const next = new Set(prev); if (next.has(o.contactId)) next.delete(o.contactId); else next.add(o.contactId); return next; })} />
                </td>
                <td className="px-4 py-3">
                  <Link href={`/contacts/${o.contactId}`} onClick={() => setLeadNav(rows.map((r) => r.contactId))} className="font-medium hover:underline">
                    {lead?.name ?? "—"}
                  </Link>
                </td>
                {colPrefs.columns.map((col) => (
                  <td key={col.id} className={`px-4 py-3 ${col.mobile ? "text-end md:text-start" : "hidden md:table-cell"} ${col.nowrap ? "whitespace-nowrap" : ""}`}>
                    {lead ? col.cell(lead, o) : null}
                  </td>
                ))}
                <td className="px-4 py-3 text-left whitespace-nowrap md:opacity-0 md:group-hover:opacity-100">
                  {o.status !== "open" && (
                    <button
                      onClick={() => reopen(o)}
                      disabled={hasOpenDeal(o.contactId)}
                      title={hasOpenDeal(o.contactId) ? "לליד הזה כבר יש עסקה פתוחה" : "פתיחה מחדש (בשלב פולו-אפ)"}
                      className="text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-40 disabled:no-underline text-xs me-2"
                    >
                      החזרה לפעילות
                    </button>
                  )}
                  <button onClick={() => setEditingId(o.id)} className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 text-xs me-2">
                    עריכה
                  </button>
                  {canDelete && (
                    <button onClick={() => handleDelete(o.id)} className="text-neutral-400 hover:text-red-500 text-xs">
                      מחיקה
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          {visible.length < rows.length && (
            <tr>
              <td colSpan={colSpan} className="px-4 py-3 text-center">
                <button onClick={() => setLimit((n) => n + 300)} className="text-sm text-sky-600 dark:text-sky-400 hover:underline">
                  הצגת עוד 300 (נותרו {(rows.length - visible.length).toLocaleString("he-IL")}) — או צמצמו בחיפוש
                </button>
              </td>
            </tr>
          )}
          {rows.length === 0 && (
            <tr>
              <td colSpan={colSpan} className="px-4 py-6 text-center text-neutral-400">
                {shown === "open" ? "אין הזדמנויות פתוחות בפייפליין הזה." : "אין עסקאות מתאימות."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
      {stagePrompt.element}
      {(() => {
        const picked = rows.filter((o) => selected.has(o.contactId)).map((o) => contacts.find((c) => c.id === o.contactId)).filter((c): c is NonNullable<typeof c> => Boolean(c));
        return picked.length > 0 ? <BulkBar contacts={picked} onClear={() => setSelected(new Set())} /> : null;
      })()}
      {(() => {
        const opp = rows.find((o) => o.id === editingId);
        const lead = opp && contacts.find((c) => c.id === opp.contactId);
        return opp && lead ? <EditLeadSheet contact={lead} opp={opp} onClose={() => setEditingId(null)} /> : null;
      })()}
    </div>
  );
}
