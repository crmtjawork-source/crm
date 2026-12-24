"use client";

import { confirmAction } from "@/lib/confirm";
import { useMemo, useState, type ReactNode } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { useStore } from "@/lib/store";
import { useFilterTemplates, type FilterTemplate } from "@/lib/useFilterTemplates";
import { useAuth } from "@/lib/auth";
import { LeadFilterPanel } from "@/components/leads/LeadFilterPanel";
import { compileFilter, condComplete, describeCond, EMPTY_FILTER, type FilterField, type LeadFilter } from "@/lib/leadFilters";

type SavedView = { name: string; filter: LeadFilter };

// The active filter survives leaving the page (per tab). Templates are saved
// for the team; views from before templates existed stay in their browser.
function readJson<T>(storage: "local" | "session", key: string, fallback: T): T {
  try {
    const raw = (storage === "local" ? localStorage : sessionStorage).getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(storage: "local" | "session", key: string, value: unknown) {
  try {
    (storage === "local" ? localStorage : sessionStorage).setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable (private mode) — the filter just isn't remembered
  }
}

// Advanced filtering for any list of records. `scope` names the list (it keys
// the saved state); `fields` describes what can be filtered. Place `controls`
// next to the page's other filters and `chips` under them.
export function useRecordFilter<T>(scope: string, fields: FilterField<T>[], title = "סינון") {
  const { membership } = useAuth();
  const orgKey = membership?.orgId ?? "";
  const filterKey = `crm-filter:${orgKey}:${scope}`;
  const viewsKey = `crm-views:${orgKey}:${scope}`;
  const pickedKey = `crm-filter-template:${orgKey}:${scope}`;
  // Leads and every pipeline share the same templates.
  const { templates: all, save: saveTemplate, remove: removeTemplate } = useFilterTemplates(orgKey, scope.startsWith("pipeline:") ? "leads" : scope);
  const { members, currentMemberId } = useStore();
  const me = members.find((m) => m.id === currentMemberId);
  const isAdmin = me?.role === "owner" || me?.role === "admin";
  const userId = useAuth().session?.user.id;
  const [filter, setFilterState] = useState<LeadFilter>(() => readJson("session", filterKey, EMPTY_FILTER));
  const [views, setViewsState] = useState<SavedView[]>(() => readJson("local", viewsKey, []));
  const [picked, setPickedState] = useState<string>(() => readJson("session", pickedKey, "")); // template id, or "view:<name>"
  const [saving, setSaving] = useState<LeadFilter | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  // Another list (e.g. a different pipeline): load its own saved state.
  const [loadedKey, setLoadedKey] = useState(filterKey);
  if (loadedKey !== filterKey) {
    setLoadedKey(filterKey);
    setFilterState(readJson("session", filterKey, EMPTY_FILTER));
    setViewsState(readJson("local", viewsKey, []));
    setPickedState(readJson("session", pickedKey, ""));
  }

  const fieldsByKey = new Map(fields.map((f) => [f.key, f]));
  const matches = useMemo(() => compileFilter(filter, fields), [filter, fields]);
  const active = filter.conds.filter((c) => condComplete(fieldsByKey.get(c.field), c));

  // Only templates this list can apply: every field exists here, and a stage belongs to this pipeline.
  const templates = all.filter((t) =>
    t.filter.conds.every((c) => {
      const f = fieldsByKey.get(c.field);
      return f && (c.field !== "deal:stage" || c.values.length === 0 || c.values.some((v) => f.options?.some((o) => o.value === v)));
    })
  );
  const template = templates.find((t) => t.id === picked);
  const view = picked.startsWith("view:") ? views.find((v) => `view:${v.name}` === picked) : undefined;
  const canEdit = (t: FilterTemplate) => t.createdBy === userId || (t.shared && isAdmin);
  const changed = template ? JSON.stringify(template.filter) !== JSON.stringify(filter) : false;

  function setFilter(f: LeadFilter, pick = "") {
    setFilterState(f);
    setPickedState(pick);
    writeJson("session", filterKey, f);
    writeJson("session", pickedKey, pick);
  }
  function deleteView(name: string) {
    const next = views.filter((v) => v.name !== name);
    setViewsState(next);
    writeJson("local", viewsKey, next);
    setFilter(filter);
  }

  const controls: ReactNode = (
    <>
      <button
        onClick={() => setPanelOpen(true)}
        className={`px-3 py-1.5 text-sm rounded-md border ${active.length ? "border-neutral-900 dark:border-white font-medium" : "border-neutral-200 dark:border-neutral-800"}`}
      >
        ⚲ סינון{active.length ? ` (${active.length})` : ""}
      </button>
      {(templates.length > 0 || views.length > 0) && (
        <select
          aria-label="תבניות סינון"
          value={template || view ? picked : ""}
          onChange={(e) => {
            const id = e.target.value;
            const f = id.startsWith("view:") ? views.find((v) => `view:${v.name}` === id)?.filter : templates.find((t) => t.id === id)?.filter;
            setFilter(f ?? EMPTY_FILTER, f ? id : "");
          }}
          className="px-2 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent max-w-56"
        >
          <option value="">תבניות סינון</option>
          {[
            { label: "של הצוות", items: templates.filter((t) => t.shared) },
            { label: "רק שלי", items: templates.filter((t) => !t.shared) },
          ].map(
            (g) =>
              g.items.length > 0 && (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              )
          )}
          {views.length > 0 && (
            <optgroup label="שמורות בדפדפן הזה">
              {views.map((v) => (
                <option key={v.name} value={`view:${v.name}`}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      )}
      {panelOpen && (
        <LeadFilterPanel
          title={title}
          fields={fields}
          filter={filter}
          onClose={() => setPanelOpen(false)}
          onApply={(f) => {
            setFilter(f, f.conds.length ? picked : "");
            setPanelOpen(false);
          }}
          onSaveTemplate={(f) => {
            setFilter(f, picked);
            setPanelOpen(false);
            setSaving(f);
          }}
        />
      )}
      {saving && (
        <SaveTemplate
          current={template && canEdit(template) ? template : undefined}
          taken={all.map((t) => t.name)}
          suggested={view?.name ?? ""}
          onClose={() => setSaving(null)}
          onSave={async (t) => {
            const saved = await saveTemplate({ ...t, filter: saving });
            setFilter(saved.filter, saved.id);
            setSaving(null);
          }}
        />
      )}
    </>
  );

  const chips: ReactNode =
    active.length > 0 ? (
      <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
        {active.map((c, i) => (
          <span key={c.id} className="inline-flex items-center gap-1">
            {i > 0 && <span className="text-neutral-400">{filter.match === "all" ? "וגם" : "או"}</span>}
            <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 dark:bg-neutral-800 ps-2.5 pe-1 py-1">
              <button onClick={() => setPanelOpen(true)} className="hover:underline">
                {describeCond(fieldsByKey.get(c.field), c)}
              </button>
              <button onClick={() => setFilter({ ...filter, conds: filter.conds.filter((x) => x.id !== c.id) }, picked)} aria-label="הסרת התנאי" className="text-neutral-400 hover:text-red-500 px-1">
                ×
              </button>
            </span>
          </span>
        ))}
        {(!template || changed) && (
          <button onClick={() => setSaving(filter)} className="text-neutral-500 hover:underline ms-1">
            שמירה כתבנית
          </button>
        )}
        {template && canEdit(template) && (
          <button
            onClick={async () => {
              if (!(await confirmAction(`למחוק את התבנית "${template.name}"${template.shared ? " לכל הצוות" : ""}?`))) return;
              await removeTemplate(template.id).then(() => setFilter(filter), (e: Error) => window.alert(e.message));
            }}
            className="text-neutral-400 hover:text-red-500 hover:underline"
          >
            מחיקת התבנית
          </button>
        )}
        {view && (
          <button onClick={async () => (await confirmAction(`למחוק את "${view.name}"?`)) && deleteView(view.name)} className="text-neutral-400 hover:text-red-500 hover:underline">
            מחיקה
          </button>
        )}
        <button onClick={() => setFilter(EMPTY_FILTER)} className="text-neutral-400 hover:underline">
          ניקוי
        </button>
      </div>
    ) : null;

  return { matches, active: active.length, controls, chips, filter };
}

// Names a template and chooses who sees it; an open template can be updated instead.
function SaveTemplate({
  current,
  taken,
  suggested,
  onSave,
  onClose,
}: {
  current?: FilterTemplate;
  taken: string[];
  suggested: string;
  onSave: (t: { id?: string; name: string; shared: boolean }) => Promise<void>;
  onClose: () => void;
}) {
  const [asNew, setAsNew] = useState(!current);
  const [name, setName] = useState(current?.name ?? suggested);
  const [shared, setShared] = useState(current?.shared ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setError("צריך לתת שם לתבנית");
    if (taken.includes(n) && (asNew || n !== current?.name)) return setError("כבר יש תבנית בשם הזה");
    setBusy(true);
    try {
      await onSave({ id: asNew ? undefined : current?.id, name: n, shared });
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
      setBusy(false);
    }
  }

  return (
    <Sheet title="שמירת תבנית סינון" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {current && (
          <div className="space-y-1.5 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="mode" checked={!asNew} onChange={() => (setAsNew(false), setName(current.name))} /> עדכון ״{current.name}״
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="mode" checked={asNew} onChange={() => (setAsNew(true), setName(""))} /> תבנית חדשה
            </label>
          </div>
        )}
        <label className="block text-xs text-neutral-500">
          שם התבנית
          <input
            autoFocus
            value={name}
            maxLength={80}
            onChange={(e) => (setName(e.target.value), setError(""))}
            placeholder="למשל: הון מעל 150 אלף ומחפש השקעה"
            className="mt-1 w-full px-2 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent text-neutral-900 dark:text-neutral-100"
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> כל הצוות רואה את התבנית
        </label>
        {error && <p className="text-xs text-red-500">{error}</p>}
        <button type="submit" disabled={busy} className="px-4 py-2 text-sm rounded-lg bg-tint text-white disabled:opacity-40">
          {busy ? "שומר…" : "שמירה"}
        </button>
      </form>
    </Sheet>
  );
}
