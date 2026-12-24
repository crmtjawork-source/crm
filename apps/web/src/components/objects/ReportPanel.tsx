"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { useMatchingConfig } from "@/lib/useMatchingConfig";
import { updateRecord } from "@/lib/useRecords";
import { computeReport, DEFAULT_COSTS, money, parseReport, percent, REPORT_KEY, reportDefaults, type Report, type ReportInputs } from "@/lib/propertyReport";
import type { CrmRecord, ObjectType } from "@/lib/types";

const input = "w-full px-2 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent";
const heading = "text-sm font-semibold text-neutral-500 mb-2";

const summary = (r: Report): [string, string][] =>
  (
    [
      ["הון עצמי נדרש", r.cashNeeded !== undefined ? money(r.cashNeeded) : ""],
      ["החזר משכנתא חודשי", r.payment !== undefined ? money(r.payment) : ""],
      ["תזרים חודשי", r.cashFlow !== undefined ? money(r.cashFlow) : ""],
      ["תשואה ברוטו", r.grossYield !== undefined ? percent(r.grossYield) : ""],
      ["תשואה נטו", r.netYield !== undefined ? percent(r.netYield) : ""],
      ["תשואה על ההון", r.cashYield !== undefined ? percent(r.cashYield) : ""],
      ["מתחת לשווי השוק", r.belowMarket !== undefined ? money(r.belowMarket) : ""],
      ["מחיר למ״ר", r.perMeter !== undefined ? money(r.perMeter) : ""],
    ] as [string, string][]
  ).filter(([, v]) => v);

function Figures({ report }: { report: Report }) {
  const rows = summary(report);
  if (!rows.length) return <p className="text-xs text-neutral-400">עוד אין מספיק נתונים לחישוב.</p>;
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-neutral-500">{label}</dt>
          <dd className="font-bold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// "דוח השקעה" on a property: the place to fill in the data, with the figures
// worked out from it. The client sees it on the shared page once it is ticked there.
export function ReportPanel({ type, record, onChanged }: { type: ObjectType; record: CrmRecord; onChanged: (r: CrmRecord) => void }) {
  const { config, ready } = useMatchingConfig();
  const [open, setOpen] = useState(false);
  if (!ready || type.id !== config.propertyTypeId) return null;
  const saved = parseReport(record.data);
  const own = reportDefaults(config, type.fields, record.data);
  return (
    <section>
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold text-neutral-500">דוח השקעה</h2>
        <button onClick={() => setOpen(true)} className="text-xs px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800">
          {saved ? "עריכת הנתונים" : "מילוי נתונים לדוח"}
        </button>
      </div>
      <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm p-4 space-y-3">
        {saved ? (
          <>
            <Figures report={computeReport(saved, own)} />
            <p className="text-[11px] text-neutral-400">הלקוח רואה את הדוח בעמוד השיתוף, אחרי שמסמנים בו ״דוח השקעה״.</p>
          </>
        ) : (
          <p className="text-sm text-neutral-500">ממלאים עלויות, משכנתא ושכירות, והמערכת מחשבת הון עצמי, תזרים ותשואה.</p>
        )}
      </div>
      {open && (
        <ReportForm
          initial={saved}
          own={own}
          ownRent={Boolean(config.property.rentKey)}
          defaultLtv={config.formula.ltv * 100}
          onClose={() => setOpen(false)}
          onSave={async (inputs, rent) => {
            const rentKey = config.property.rentKey;
            const patch: CrmRecord["data"] = { [REPORT_KEY]: JSON.stringify(inputs) };
            if (rentKey && rent !== own.rent) patch[rentKey] = rent ?? null;
            onChanged(await updateRecord(type, record, patch));
            setOpen(false);
          }}
        />
      )}
    </section>
  );
}

function Num({ label, hint, value, onChange, placeholder }: { label: string; hint?: string; value?: number; onChange: (v?: number) => void; placeholder?: string }) {
  return (
    <label className="block text-xs text-neutral-500">
      {label}
      <input
        type="number"
        min={0}
        step="any"
        inputMode="decimal"
        dir="ltr"
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)))}
        className={`${input} mt-1 text-end text-neutral-900 dark:text-neutral-100`}
      />
      {hint && <span className="text-[11px] text-neutral-400">{hint}</span>}
    </label>
  );
}

function ReportForm({
  initial,
  own,
  ownRent,
  defaultLtv,
  onClose,
  onSave,
}: {
  initial: ReportInputs | null;
  own: { price?: number; rent?: number; size?: number };
  ownRent: boolean;
  defaultLtv: number;
  onClose: () => void;
  onSave: (inputs: ReportInputs, rent?: number) => Promise<void>;
}) {
  const [f, setF] = useState<ReportInputs>(() => initial ?? { ltv: defaultLtv, costs: DEFAULT_COSTS.map((label) => ({ label })), comps: [] });
  const [rent, setRent] = useState(own.rent ?? initial?.rent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<ReportInputs>) => setF((x) => ({ ...x, ...patch }));
  const cost = (i: number, patch: Partial<ReportInputs["costs"][number]>) => set({ costs: f.costs.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const comp = (i: number, patch: Partial<ReportInputs["comps"][number]>) => set({ comps: f.comps.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const report = computeReport(f, { ...own, rent });
  const missing = [
    report.price === undefined && "מחיר",
    rent === undefined && "שכירות",
    f.ltv === undefined && "אחוז מימון",
    Boolean(f.ltv) && f.rate === undefined && "ריבית",
    Boolean(f.ltv) && !f.years && "תקופת המשכנתא",
  ].filter(Boolean);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave(
        {
          ...f,
          price: f.price === own.price ? undefined : f.price,
          size: f.size === own.size ? undefined : f.size,
          rent: ownRent ? undefined : rent,
          costs: f.costs.filter((c) => c.label.trim() || c.amount),
          comps: f.comps.filter((c) => c.address.trim() || c.price),
          notes: f.notes?.trim() || undefined,
        },
        rent
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "השמירה נכשלה");
      setBusy(false);
    }
  }

  const add = "mt-2 inline-flex items-center gap-1 text-xs text-tint hover:underline";
  const remove = "shrink-0 p-1.5 text-neutral-400 hover:text-red-500";
  return (
    <Sheet title="נתונים לדוח ההשקעה" onClose={onClose} wide>
      <div className="space-y-6">
        <section>
          <h3 className={heading}>הנכס</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Num label="מחיר קנייה (₪)" value={f.price} onChange={(price) => set({ price })} placeholder={own.price?.toLocaleString("en-US")} hint={own.price ? "ריק = המחיר המבוקש" : undefined} />
            <Num label="שווי שוק / שמאות (₪)" value={f.marketValue} onChange={(marketValue) => set({ marketValue })} />
            <Num label="שטח (מ״ר)" value={f.size} onChange={(size) => set({ size })} placeholder={own.size?.toString()} hint={own.size ? "ריק = השטח שבכרטיס" : undefined} />
          </div>
        </section>

        <section>
          <h3 className={heading}>משכנתא</h3>
          <div className="grid grid-cols-3 gap-3">
            <Num label="אחוז מימון (%)" value={f.ltv} onChange={(ltv) => set({ ltv: ltv === undefined ? undefined : Math.min(ltv, 100) })} />
            <Num label="ריבית שנתית (%)" value={f.rate} onChange={(rate) => set({ rate })} />
            <Num label="תקופה (שנים)" value={f.years} onChange={(years) => set({ years })} />
          </div>
        </section>

        <section>
          <h3 className={heading}>שכירות</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Num label="שכירות חודשית צפויה (₪)" value={rent} onChange={setRent} hint={ownRent ? "נשמר גם בשדה השכירות של הנכס" : undefined} />
            <Num label="הוצאות חודשיות (₪)" value={f.monthlyCosts} onChange={(monthlyCosts) => set({ monthlyCosts })} hint="ועד בית, ביטוח, ניהול" />
            <Num label="חודשים ריקים בשנה" value={f.vacantMonths} onChange={(vacantMonths) => set({ vacantMonths: vacantMonths === undefined ? undefined : Math.min(vacantMonths, 12) })} />
          </div>
        </section>

        <section>
          <h3 className={heading}>עלויות חד־פעמיות</h3>
          <ul className="space-y-2">
            {f.costs.map((c, i) => (
              <li key={i} className="flex items-center gap-2">
                <input value={c.label} onChange={(e) => cost(i, { label: e.target.value })} placeholder="שם העלות" aria-label="שם העלות" className={input} />
                <input type="number" min={0} step="any" inputMode="decimal" dir="ltr" value={c.amount ?? ""} onChange={(e) => cost(i, { amount: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) })} placeholder="₪" aria-label={`סכום: ${c.label}`} className={`${input} !w-36 text-end`} />
                <button type="button" onClick={() => set({ costs: f.costs.filter((_, j) => j !== i) })} aria-label={`הסרת ${c.label || "עלות"}`} className={remove}>
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => set({ costs: [...f.costs, { label: "" }] })} className={add}>
            <Plus className="h-3.5 w-3.5" /> עלות נוספת
          </button>
        </section>

        <section>
          <h3 className={heading}>עסקאות דומות באזור</h3>
          <ul className="space-y-2">
            {f.comps.map((c, i) => (
              <li key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input value={c.address} onChange={(e) => comp(i, { address: e.target.value })} placeholder="כתובת" aria-label="כתובת" className={input} />
                <input type="number" min={0} step="any" inputMode="decimal" dir="ltr" value={c.price ?? ""} onChange={(e) => comp(i, { price: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) })} placeholder="מחיר ₪" aria-label="מחיר" className={`${input} !w-36 text-end`} />
                <input type="number" min={0} step="any" inputMode="decimal" dir="ltr" value={c.size ?? ""} onChange={(e) => comp(i, { size: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) })} placeholder="מ״ר" aria-label="שטח במטרים" className={`${input} !w-24 text-end`} />
                <button type="button" onClick={() => set({ comps: f.comps.filter((_, j) => j !== i) })} aria-label="הסרת העסקה" className={remove}>
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => set({ comps: [...f.comps, { address: "" }] })} className={add}>
            <Plus className="h-3.5 w-3.5" /> הוספת עסקה
          </button>
        </section>

        <label className="block text-xs text-neutral-500">
          הסבר ללקוח (מופיע בדוח)
          <textarea value={f.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} rows={3} dir="auto" className={`${input} mt-1 text-neutral-900 dark:text-neutral-100`} />
        </label>

        <section className="rounded-xl bg-black/[.03] dark:bg-white/5 p-4">
          <h3 className={heading}>התוצאה</h3>
          <Figures report={report} />
          {missing.length > 0 && <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">לחישוב המלא חסר: {missing.join(", ")}.</p>}
        </section>

        <div className="flex items-center gap-3">
          <button onClick={save} disabled={busy} className="px-4 py-2 text-sm rounded-lg bg-tint text-white disabled:opacity-40">
            {busy ? "שומר…" : "שמירה"}
          </button>
          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>
      </div>
    </Sheet>
  );
}
