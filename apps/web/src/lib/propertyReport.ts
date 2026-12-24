import type { MatchingConfig } from "./matching";
import type { CrmRecord, ObjectField } from "./types";

// The investment report of a property: what the team types in, and the figures
// worked out from it. The inputs live on the record itself under a reserved
// key; a shared page shows the report only when that key is on its allow-list.
export const REPORT_KEY = "_report";

export type ReportInputs = {
  price?: number; // purchase price, when it differs from the asking price field
  marketValue?: number; // appraisal / estimated value
  size?: number; // m², for price-per-metre
  ltv?: number; // % financed
  rate?: number; // yearly interest, %
  years?: number;
  rent?: number; // only when the organisation has no rent field on the property
  monthlyCosts?: number; // building fee, insurance, management…
  vacantMonths?: number; // expected empty months a year
  costs: { label: string; amount?: number }[]; // one-off purchase costs
  comps: { address: string; price?: number; size?: number }[]; // similar deals nearby
  notes?: string; // shown to the client
};

export const DEFAULT_COSTS = ["מס רכישה", "עורך דין", "תיווך", "ליווי", "שיפוץ", "שמאות ומשכנתא"];

const num = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => x && typeof x === "object") : []);

export function parseReport(data: CrmRecord["data"]): ReportInputs | null {
  const raw = data[REPORT_KEY];
  if (typeof raw !== "string" || !raw) return null;
  try {
    const r = JSON.parse(raw) as Record<string, unknown>;
    return {
      price: num(r.price),
      marketValue: num(r.marketValue),
      size: num(r.size),
      ltv: num(r.ltv),
      rate: num(r.rate),
      years: num(r.years),
      rent: num(r.rent),
      monthlyCosts: num(r.monthlyCosts),
      vacantMonths: num(r.vacantMonths),
      costs: list(r.costs).map((c) => ({ label: str(c.label), amount: num(c.amount) })),
      comps: list(r.comps).map((c) => ({ address: str(c.address), price: num(c.price), size: num(c.size) })),
      notes: str(r.notes) || undefined,
    };
  } catch {
    return null;
  }
}

// What the property's own fields already say.
export function reportDefaults(cfg: MatchingConfig, fields: Pick<ObjectField, "key" | "label" | "type">[], data: CrmRecord["data"]) {
  const sizeKey = fields.find((f) => f.type === "number" && /מ["״']ר/.test(f.label))?.key;
  return {
    price: cfg.property.priceKey ? num(data[cfg.property.priceKey]) : undefined,
    rent: cfg.property.rentKey ? num(data[cfg.property.rentKey]) : undefined,
    size: sizeKey ? num(data[sizeKey]) : undefined,
  };
}

export type Report = ReturnType<typeof computeReport>;

// Every figure is undefined until the inputs it needs exist, so nothing is
// ever shown on a guess.
export function computeReport(i: ReportInputs, own: { price?: number; rent?: number; size?: number }) {
  const price = i.price ?? own.price;
  const rent = own.rent ?? i.rent;
  const size = i.size ?? own.size;
  const costs = i.costs.filter((c) => c.amount).map((c) => ({ label: c.label || "אחר", amount: c.amount! }));
  const costsTotal = costs.reduce((s, c) => s + c.amount, 0);
  const loan = price !== undefined && i.ltv !== undefined ? (price * Math.min(i.ltv, 100)) / 100 : undefined;
  const equity = price !== undefined && loan !== undefined ? price - loan : undefined;
  const cashNeeded = equity !== undefined ? equity + costsTotal : undefined;
  const payment = loan === undefined ? undefined : loan === 0 ? 0 : i.rate !== undefined && i.years ? monthlyMortgage(loan, i.rate, i.years) : undefined;
  const yearRent = rent !== undefined ? rent * (12 - Math.min(i.vacantMonths ?? 0, 12)) : undefined;
  const yearNet = yearRent !== undefined ? yearRent - (i.monthlyCosts ?? 0) * 12 : undefined;
  const cashFlow = yearNet !== undefined && payment !== undefined ? yearNet / 12 - payment : undefined;
  const comps = i.comps.filter((c) => c.address || c.price).map((c) => ({ ...c, perMeter: c.price && c.size ? c.price / c.size : undefined }));
  const perMeters = comps.flatMap((c) => (c.perMeter ? [c.perMeter] : []));
  return {
    price,
    rent,
    size,
    marketValue: i.marketValue,
    belowMarket: i.marketValue && price !== undefined ? i.marketValue - price : undefined,
    ltv: i.ltv,
    rate: i.rate,
    years: i.years,
    loan,
    equity,
    costs,
    costsTotal,
    cashNeeded,
    payment,
    monthlyCosts: i.monthlyCosts,
    vacantMonths: i.vacantMonths,
    cashFlow,
    grossYield: price && rent !== undefined ? ((rent * 12) / price) * 100 : undefined,
    netYield: price && yearNet !== undefined ? (yearNet / (price + costsTotal)) * 100 : undefined,
    cashYield: cashNeeded && cashFlow !== undefined ? ((cashFlow * 12) / cashNeeded) * 100 : undefined,
    perMeter: price && size ? price / size : undefined,
    comps,
    compsPerMeter: perMeters.length ? perMeters.reduce((a, b) => a + b, 0) / perMeters.length : undefined,
    notes: i.notes,
  };
}

// Fixed monthly payment of a fully amortised loan.
export function monthlyMortgage(loan: number, yearlyRate: number, years: number): number {
  const n = years * 12;
  const r = yearlyRate / 100 / 12;
  return r === 0 ? loan / n : (loan * r) / (1 - Math.pow(1 + r, -n));
}

// Figures keep a left-to-right run so a minus sign stays on the correct side in Hebrew text.
export const money = (n: number) => `\u2066${n < 0 ? "-" : ""}₪${Math.abs(Math.round(n)).toLocaleString("he-IL")}\u2069`;
export const percent = (n: number) => `\u2066${n.toFixed(1)}%\u2069`;
