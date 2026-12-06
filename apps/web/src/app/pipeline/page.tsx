"use client";

import { useMemo, useState } from "react";
import { PageSkeleton } from "@/components/ui/Skeleton";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useStore } from "@/lib/store";
import { PipelineTable } from "@/components/PipelineTable";
import { downloadCsv } from "@/lib/exportCsv";
import { buildDealFilterFields, buildFilterFields } from "@/lib/leadFilters";
import { useRecordFilter } from "@/components/FilterBar";
import { RecentSearchInput } from "@/components/RecentSearchInput";
import type { OpportunityStatus } from "@/lib/types";

type Outcome = OpportunityStatus | "all";
const OUTCOMES: { id: Outcome; label: string }[] = [
  { id: "open", label: "פתוחות" },
  { id: "lost", label: "לא נסגרה עסקה" },
  { id: "won", label: "נסגרו" },
  { id: "abandoned", label: "בוטלו" },
  { id: "all", label: "הכל" },
];

// @dnd-kit's internal id generator (useUniqueId) is a module-level counter
// that never resets between requests on a long-lived server process, so
// its SSR output drifts from a fresh client render and React logs a
// (harmless but noisy) hydration mismatch on the aria-describedby it
// generates. The board is an internal, auth-gated tool with nothing worth
// server-rendering anyway, so skipping SSR for it sidesteps the mismatch
// at the root instead of chasing dnd-kit internals.
const PipelineBoard = dynamic(() => import("@/components/PipelineBoard").then((m) => m.PipelineBoard), {
  ssr: false,
  loading: () => <PageSkeleton />,
});

const remembered = (key: string): string | null => {
  try {
    return sessionStorage.getItem(`crm-pipeline-${key}`);
  } catch {
    return null;
  }
};
const remember = (key: string, value: string) => {
  try {
    sessionStorage.setItem(`crm-pipeline-${key}`, value);
  } catch {
    // storage unavailable — just not remembered
  }
};

export default function PipelinePage() {
  const { pipelines, contacts, opportunities, addOpportunity, addPipeline, members, campaigns, leadStatuses, leadFields, lostReasons } = useStore();
  // Kanban / table, the pipeline and the search are remembered for this tab,
  // so going back from a lead's card returns to exactly what was on screen.
  const [pipelineId, setPipelineIdState] = useState(() => remembered("pipeline") ?? pipelines[0]?.id ?? "");
  const pipeline = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0];

  const [view, setViewState] = useState<"board" | "table">(() => (remembered("view") === "table" ? "table" : "board"));
  // Which deals the list shows: open ones by default, or every deal that ended in a given way.
  const [outcome, setOutcomeState] = useState<Outcome>(() => (OUTCOMES.some((x) => x.id === remembered("outcome")) ? (remembered("outcome") as Outcome) : "open"));
  const setOutcome = (v: Outcome) => (setOutcomeState(v), remember("outcome", v));
  const [search, setSearchState] = useState(() => remembered("search") ?? "");
  const setPipelineId = (v: string) => (setPipelineIdState(v), remember("pipeline", v));
  const setView = (v: "board" | "table") => (setViewState(v), remember("view", v));
  const setSearch = (v: string) => (setSearchState(v), remember("search", v));
  const [showForm, setShowForm] = useState(false);
  const [contactId, setContactId] = useState("");
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");

  const [showNewPipeline, setShowNewPipeline] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState("");

  const filterFields = useMemo(() => {
    const leadSide = buildFilterFields({ contacts, leadFields, leadStatuses, pipelines, campaigns, members, dealOf: new Map() });
    const byId = new Map(contacts.map((c) => [c.id, c]));
    return buildDealFilterFields(leadSide, (o) => byId.get(o.contactId), pipeline ?? { id: "", name: "", stages: [] }, lostReasons);
  }, [contacts, leadFields, leadStatuses, pipelines, campaigns, members, pipeline, lostReasons]);
  const dealFilter = useRecordFilter(`pipeline:${pipeline?.id ?? ""}`, filterFields, "סינון עסקאות");

  if (!pipeline) return null;

  function handleExport() {
    const rows = opportunities
      .filter((o) => o.pipelineId === pipeline!.id)
      .map((o) => {
        const contactName = contacts.find((c) => c.id === o.contactId)?.name ?? "";
        const stageName = pipeline!.stages.find((s) => s.id === o.stageId)?.name ?? "";
        const outcome = { open: "פתוחה", won: "נסגרה", lost: "לא נסגרה", abandoned: "בוטלה" }[o.status];
        return [o.title, contactName, stageName, String(o.value), outcome, o.lostReason ?? ""];
      });
    downloadCsv(`${pipeline!.name}.csv`, ["כותרת", "ליד", "שלב", "שווי", "תוצאה", "סיבה"], rows);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!contactId || !pipeline) return;
    const contactName = contacts.find((c) => c.id === contactId)?.name ?? "";
    await addOpportunity({
      contactId,
      pipelineId: pipeline.id,
      stageId: pipeline.stages[0].id,
      title: title.trim() || contactName,
      value: Number(value) || 0,
    });
    setContactId("");
    setTitle("");
    setValue("");
    setShowForm(false);
  }

  async function handleNewPipeline(e: React.FormEvent) {
    e.preventDefault();
    if (!newPipelineName.trim()) return;
    const created = await addPipeline(newPipelineName.trim());
    setPipelineId(created.id);
    setNewPipelineName("");
    setShowNewPipeline(false);
  }

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <select
            value={pipeline.id}
            onChange={(e) => setPipelineId(e.target.value)}
            className="text-xl font-bold bg-transparent border-none outline-none cursor-pointer"
          >
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setShowNewPipeline((v) => !v)}
            className="text-xs text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:underline"
          >
            + פייפליין חדש
          </button>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden text-sm">
            <button
              onClick={() => setView("board")}
              className={`px-3 py-1.5 ${view === "board" ? "bg-tint text-white" : ""}`}
            >
              קנבן
            </button>
            <button
              onClick={() => setView("table")}
              className={`px-3 py-1.5 ${view === "table" ? "bg-tint text-white" : ""}`}
            >
              טבלה
            </button>
          </div>
          <Link href="/contacts" className="text-sm px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800" title="כל הלידים, כולל אלה בלי עסקה פתוחה">
            כל הלידים
          </Link>
          <Link href="/contacts/new" className="text-sm px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800">
            + ליד חדש
          </Link>
          <button
            onClick={handleExport}
            className="text-sm px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800"
          >
            ייצוא CSV
          </button>
          <button
            onClick={() => setShowForm((v) => !v)}
            className="text-sm px-3 py-1.5 rounded-md bg-tint text-white"
          >
            + הזדמנות חדשה
          </button>
        </div>
      </div>

      {showNewPipeline && (
        <form onSubmit={handleNewPipeline} className="mb-4 flex items-end gap-2 rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm p-3">
          <label className="text-sm flex-1">
            <span className="block text-xs text-neutral-500 mb-1">שם הפייפליין החדש</span>
            <input
              autoFocus
              value={newPipelineName}
              onChange={(e) => setNewPipelineName(e.target.value)}
              placeholder="לדוגמה: פייפליין השכרות"
              className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            />
          </label>
          <button type="submit" className="px-3 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800">
            יצירה
          </button>
        </form>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 flex flex-wrap items-end gap-2 rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm p-3">
          <label className="text-sm">
            <span className="block text-xs text-neutral-500 mb-1">ליד</span>
            <select
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              required
              className="px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            >
              <option value="">בחירה…</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="block text-xs text-neutral-500 mb-1">כותרת (אופציונלי)</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            />
          </label>
          <label className="text-sm">
            <span className="block text-xs text-neutral-500 mb-1">שווי (₪)</span>
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              type="number"
              className="w-28 px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            />
          </label>
          <button type="submit" className="px-3 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800">
            הוספה
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <RecentSearchInput value={search} onChange={setSearch} placeholder="חיפוש בפייפליין לפי שם או טלפון…" className="w-full sm:w-72" />
        {dealFilter.controls}
      </div>
      {dealFilter.chips}
      <div className="flex flex-wrap items-center gap-1.5 mb-3" role="tablist" aria-label="תוצאת העסקה">
        {OUTCOMES.map((x) => {
          const n = opportunities.filter((o) => o.pipelineId === pipeline.id && (x.id === "all" || o.status === x.id)).length;
          return (
            <button
              key={x.id}
              role="tab"
              aria-selected={outcome === x.id}
              onClick={() => setOutcome(x.id)}
              className={`text-sm px-3 py-1 rounded-full border ${outcome === x.id ? "bg-tint text-white border-transparent" : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300"}`}
            >
              {x.label} <span className="opacity-70">{n.toLocaleString("he-IL")}</span>
            </button>
          );
        })}
      </div>
      {search.trim() && (
        <p className="mb-3 text-xs text-neutral-500">
          {view === "board" && outcome === "open"
            ? "מוצגות תוצאות החיפוש בפייפליין הזה (עסקאות פתוחות)"
            : "החיפוש בטבלה כולל עסקאות מכל תוצאה (פתוחות, לא נסגרה עסקה, נסגרו ובוטלו)"}{" "}
          — הסינון לא חל בזמן חיפוש.{" "}
          <Link href={`/contacts?q=${encodeURIComponent(search.trim())}`} className="underline">
            חיפוש בכל הלידים, כולל סגורים ובפייפליינים אחרים
          </Link>
        </p>
      )}
      {view === "board" && outcome === "open" ? (
        <PipelineBoard pipeline={pipeline} search={search} filter={dealFilter.matches} />
      ) : (
        <PipelineTable pipeline={pipeline} search={search} filter={dealFilter.matches} status={outcome} />
      )}
    </div>
  );
}
