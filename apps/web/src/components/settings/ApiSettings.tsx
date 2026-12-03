"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useStore } from "@/lib/store";
import { apiGet, apiPost, ApiError } from "@/lib/api";
import { CopyButton } from "@/components/CopyButton";
import { confirmAction } from "@/lib/confirm";

type Level = "none" | "read" | "write";
type Perms = { leads: Level; objects: Record<string, Level> };
type Key = { id: string; name: string; key_prefix: string; permissions: Partial<Perms>; created_at: string; last_used_at: string | null; expires_at: string | null; revoked_at: string | null };
type Audit = { id: number; key_id: string | null; method: string; path: string; status: number; detail: string | null; at: string };

const field = "px-2 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent";
const LEVELS: { id: Level; label: string }[] = [
  { id: "none", label: "אין גישה" },
  { id: "read", label: "קריאה בלבד" },
  { id: "write", label: "קריאה וכתיבה" },
];
const noopSubscribe = () => () => {};
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "—");

function summary(p: Partial<Perms>, names: Map<string, string>): string {
  const parts: string[] = [];
  const lv = (l?: Level) => (l === "write" ? "קריאה+כתיבה" : l === "read" ? "קריאה" : "");
  if (lv(p.leads)) parts.push(`לידים: ${lv(p.leads)}`);
  for (const [id, l] of Object.entries(p.objects ?? {})) if (lv(l)) parts.push(`${id === "*" ? "שאר הטבלאות" : (names.get(id) ?? "טבלה שנמחקה")}: ${lv(l)}`);
  return parts.join(" · ") || "ללא הרשאות";
}

function PermissionEditor({ value, onChange }: { value: Perms; onChange: (p: Perms) => void }) {
  const { objectTypes } = useStore();
  const row = (label: string, level: Level, set: (l: Level) => void) => (
    <label key={label} className="flex items-center gap-3 text-sm">
      <span className="flex-1 min-w-0 truncate">{label}</span>
      <select value={level} onChange={(e) => set(e.target.value as Level)} className={field}>
        {LEVELS.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
  const setObj = (id: string, l: Level) => onChange({ ...value, objects: { ...value.objects, [id]: l } });
  return (
    <div className="space-y-2">
      {row("לידים (כולל הערות)", value.leads, (l) => onChange({ ...value, leads: l }))}
      {objectTypes.map((t) => row(`טבלה: ${t.name}`, value.objects[t.id] ?? value.objects["*"] ?? "none", (l) => setObj(t.id, l)))}
    </div>
  );
}

// API keys for other tools (Make, Zapier, an in-house system, another CRM) to read and edit this business's data.
export function ApiSettings({ isAdmin }: { isAdmin: boolean }) {
  const { objectTypes } = useStore();
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => "");
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [msg, setMsg] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [perms, setPerms] = useState<Perms>({ leads: "read", objects: {} });
  const [expires, setExpires] = useState("");
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; perms: Perms } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());

  const load = useCallback(() => {
    apiGet<{ keys: Key[]; audit: Audit[] }>("/api/org/api-keys")
      .then((r) => {
        setKeys(r.keys);
        setAudit(r.audit);
      })
      .catch(() => setMsg("טעינת המפתחות נכשלה"));
  }, []);
  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  if (!isAdmin) return <p className="text-sm text-neutral-500">ההגדרות האלה זמינות למנהלים בלבד.</p>;
  const names = new Map(objectTypes.map((t) => [t.id, t.name]));
  const full = (p: Partial<Perms>): Perms => ({ leads: p.leads ?? "none", objects: p.objects ?? {} });

  async function create() {
    if (!name.trim()) return setMsg("צריך לתת למפתח שם");
    setBusy(true);
    setMsg("");
    try {
      const r = await apiPost<{ key: string }>("/api/org/api-keys", { action: "create", name, permissions: perms, expiresInDays: expires ? Number(expires) : null });
      setFresh({ name: name.trim(), key: r.key });
      setCreating(false);
      setName("");
      setPerms({ leads: "read", objects: {} });
      setExpires("");
      load();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "יצירת המפתח נכשלה");
    }
    setBusy(false);
  }

  async function revoke(k: Key) {
    if (!(await confirmAction(`לבטל את המפתח "${k.name}"? כלי שמשתמש בו יפסיק לעבוד מיד. אי אפשר לשחזר.`))) return;
    await apiPost("/api/org/api-keys", { action: "revoke", id: k.id });
    load();
  }

  async function savePerms() {
    if (!editing) return;
    setBusy(true);
    try {
      await apiPost("/api/org/api-keys", { action: "update", id: editing.id, permissions: editing.perms });
      setEditing(null);
      load();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "השמירה נכשלה");
    }
    setBusy(false);
  }

  const base = `${origin}/api/v1`;
  const keyName = (id: string | null) => keys?.find((k) => k.id === id)?.name ?? "—";

  return (
    <section className="mb-10 max-w-3xl space-y-8">
      <div>
        <h2 className="text-base font-semibold mb-1">חיבור כלים חיצוניים (API)</h2>
        <p className="text-sm text-neutral-500">
          מפתח API נותן לכלי אחר (Make, Zapier, מערכת פנימית, CRM אחר…) למשוך נתונים ולערוך אותם כאן, בדיוק בהרשאות שקבעתם למפתח. לכל מפתח אפשר להגדיר קריאה בלבד או גם כתיבה, לכל סוג נתונים בנפרד. מפתח לא יכול למחוק, לשלוח הודעות או לשנות הגדרות.
        </p>
      </div>

      {fresh && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800 p-4 space-y-2">
          <p className="text-sm font-medium">המפתח &quot;{fresh.name}&quot; נוצר. מעתיקים אותו עכשיו — הוא לא יוצג שוב.</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 font-mono text-xs break-all bg-white dark:bg-neutral-900 rounded-md px-2 py-1.5" dir="ltr">
              {fresh.key}
            </code>
            <CopyButton text={fresh.key} label="העתקת המפתח" />
          </div>
          <button onClick={() => setFresh(null)} className="text-xs text-neutral-500 underline">
            העתקתי, אפשר לסגור
          </button>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">מפתחות</h3>
          {!creating && (
            <button onClick={() => setCreating(true)} className="px-3 py-1.5 text-sm rounded-md bg-tint text-white">
              מפתח חדש
            </button>
          )}
        </div>
        {msg && <p className="text-sm text-red-500">{msg}</p>}

        {creating && (
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-4">
            <label className="block text-sm">
              שם המפתח (למשל שם הכלי שמתחבר)
              <input value={name} onChange={(e) => setName(e.target.value)} className={`${field} w-full mt-1`} placeholder="Make — סנכרון לקוחות" />
            </label>
            <div>
              <p className="text-sm font-medium mb-2">מה המפתח מורשה לעשות</p>
              <PermissionEditor value={perms} onChange={setPerms} />
            </div>
            <label className="block text-sm">
              תוקף בימים (ריק = ללא הגבלה)
              <input value={expires} onChange={(e) => setExpires(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className={`${field} w-28 mt-1 block`} />
            </label>
            <div className="flex gap-2">
              <button onClick={create} disabled={busy} className="px-3 py-1.5 text-sm rounded-md bg-tint text-white disabled:opacity-40">
                {busy ? "יוצר…" : "יצירה"}
              </button>
              <button onClick={() => setCreating(false)} className="px-3 py-1.5 text-sm text-neutral-400">
                ביטול
              </button>
            </div>
          </div>
        )}

        {keys === null ? (
          <p className="text-sm text-neutral-400">טוען…</p>
        ) : keys.length === 0 ? (
          <p className="text-sm text-neutral-400">עוד אין מפתחות.</p>
        ) : (
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800">
            {keys.map((k) => {
              const dead = Boolean(k.revoked_at) || (k.expires_at ? new Date(k.expires_at).getTime() < now : false);
              return (
                <li key={k.id} className={`p-3 space-y-1 ${dead ? "opacity-50" : ""}`}>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{k.name}</span>
                    <code className="text-xs text-neutral-400" dir="ltr">
                      {k.key_prefix}…
                    </code>
                    {k.revoked_at ? <span className="text-xs text-red-500">בוטל</span> : dead ? <span className="text-xs text-amber-600">פג תוקף</span> : null}
                    {!dead && (
                      <span className="ms-auto flex gap-3 text-xs">
                        <button onClick={() => setEditing(editing?.id === k.id ? null : { id: k.id, perms: full(k.permissions) })} className="text-sky-600 hover:underline">
                          הרשאות
                        </button>
                        <button onClick={() => revoke(k)} className="text-neutral-400 hover:text-red-500">
                          ביטול מפתח
                        </button>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-500">{summary(k.permissions, names)}</p>
                  <p className="text-[11px] text-neutral-400">
                    נוצר {fmt(k.created_at)} · שימוש אחרון {fmt(k.last_used_at)}
                    {k.expires_at ? ` · תוקף עד ${fmt(k.expires_at)}` : ""}
                  </p>
                  {editing?.id === k.id && (
                    <div className="pt-3 space-y-3">
                      <PermissionEditor value={editing.perms} onChange={(p) => setEditing({ id: k.id, perms: p })} />
                      <div className="flex gap-2">
                        <button onClick={savePerms} disabled={busy} className="px-3 py-1.5 text-sm rounded-md bg-tint text-white disabled:opacity-40">
                          שמירה
                        </button>
                        <button onClick={() => setEditing(null)} className="px-3 py-1.5 text-sm text-neutral-400">
                          ביטול
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">איך מתחברים</h3>
        <p className="text-xs text-neutral-500">כתובת הבסיס:</p>
        <p className="font-mono text-xs break-all rounded-md bg-neutral-50 dark:bg-neutral-900 p-2" dir="ltr">
          {base}
        </p>
        <p className="text-xs text-neutral-500">בכל בקשה שולחים את המפתח בכותרת Authorization:</p>
        <pre className="font-mono text-[11px] leading-relaxed rounded-md bg-neutral-50 dark:bg-neutral-900 p-3 overflow-x-auto" dir="ltr">{`curl ${base}/me \\
  -H "Authorization: Bearer crm_…"

# pull leads changed since a date (page with next_cursor)
curl "${base}/leads?updated_since=2026-12-01T00:00:00Z&limit=100" -H "Authorization: Bearer crm_…"

# create or update a lead (same external_ref = same lead)
curl -X POST ${base}/leads -H "Authorization: Bearer crm_…" -H "Content-Type: application/json" \\
  -d '{"external_ref":"A-1001","name":"דנה כהן","phone":"0501234567","tags":["מהאתר"],"fields":{"תקציב":"2000000"}}'

# edit a lead (by CRM id, or ref:<external_ref>)
curl -X PATCH ${base}/leads/ref:A-1001 -H "Authorization: Bearer crm_…" -H "Content-Type: application/json" \\
  -d '{"add_tags":["חם"],"fields":{"עיר":"חיפה"}}'

# the tables and their fields, then a table's records
curl ${base}/objects -H "Authorization: Bearer crm_…"
curl "${base}/objects/<table id or name>/records?limit=50" -H "Authorization: Bearer crm_…"
curl -X POST ${base}/objects/<table>/records -H "Authorization: Bearer crm_…" -H "Content-Type: application/json" \\
  -d '{"external_ref":"X-7","data":{"<field key>":"value"}}'`}</pre>
        <div className="flex flex-wrap items-center gap-3 text-xs pt-1">
          <a href={`${base}/docs`} target="_blank" rel="noreferrer" className="text-sky-600 hover:underline">
            מסמך התיעוד המלא
          </a>
          <a href={`${base}/openapi.json`} target="_blank" rel="noreferrer" className="text-sky-600 hover:underline">
            OpenAPI (ל-Make, Zapier, n8n)
          </a>
          <CopyButton
            text={`You can read and edit data in our CRM through its REST API. First read the guide at ${base}/docs (OpenAPI: ${base}/openapi.json). Authenticate every request with the header "Authorization: Bearer <API KEY>" (I will give you the key). Start with GET ${base}/me and GET ${base}/objects to see what you may access, and use field keys exactly as listed there.`}
            label="העתקת הוראות לכלי AI"
            className="!text-xs"
          />
          <span className="text-neutral-400">← מדביקים לכלי AI (ואת המפתח נותנים לו בנפרד) והוא יודע לבד מה למשוך ואיך</span>
        </div>
        <p className="text-[11px] text-neutral-400">
          נקודות קצה: GET/POST /leads · GET/PATCH /leads/:id · GET/POST /leads/:id/notes · GET /objects · GET/POST /objects/:table/records · GET/PATCH /objects/:table/records/:id. עד 300 בקשות בדקה למפתח. שגיאות חוזרות כ-JSON עם code ו-message.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">יומן פעולות (כתיבות ושגיאות, 30 ימים אחרונים)</h3>
        {audit.length === 0 ? (
          <p className="text-sm text-neutral-400">עוד אין פעולות.</p>
        ) : (
          <ul className="text-xs divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-200 dark:border-neutral-800">
            {audit.map((a) => (
              <li key={a.id} className="px-3 py-1.5 flex gap-2 items-baseline">
                <span className="text-neutral-400 shrink-0">{fmt(a.at)}</span>
                <span className="shrink-0">{keyName(a.key_id)}</span>
                <span className="font-mono shrink-0" dir="ltr">
                  {a.method} {a.path.replace("/api/v1", "")}
                </span>
                <span className={`shrink-0 ${a.status >= 400 ? "text-red-500" : "text-emerald-600"}`}>{a.status}</span>
                {a.detail && <span className="text-neutral-400 truncate">{a.detail}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
