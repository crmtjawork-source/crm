import "server-only";
import type { Db } from "./supabaseAdmin";
import { ApiError } from "./apiAuth";
import { recordTitle } from "@/lib/objects";
import type { ObjectField, ObjectType } from "@/lib/types";

// Shared by the /api/v1/objects routes: custom tables (clients, properties…) and their records.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Value = string | number | boolean | string[] | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadTypes(db: Db, orgId: string): Promise<ObjectType[]> {
  const [{ data: types }, { data: fields }] = await Promise.all([
    db.from("object_types").select("*").eq("org_id", orgId).order("position"),
    db.from("object_fields").select("*").eq("org_id", orgId).order("position"),
  ]);
  return (types ?? []).map((t: Row) => ({
    id: t.id,
    name: t.name,
    singular: t.singular,
    position: t.position,
    titleField: t.title_field ?? undefined,
    stageField: t.stage_field ?? undefined,
    fields: (fields ?? [])
      .filter((f: Row) => f.object_type_id === t.id)
      .map((f: Row): ObjectField => ({
        id: f.id,
        objectTypeId: f.object_type_id,
        key: f.key,
        label: f.label,
        type: f.type,
        options: f.options ?? [],
        relationTypeId: f.relation_type_id ?? undefined,
        section: f.section ?? undefined,
        required: f.required,
        showInList: f.show_in_list,
        position: f.position,
      })),
  }));
}

// A table by id or by name.
export async function findType(db: Db, orgId: string, idOrName: string): Promise<ObjectType> {
  const key = decodeURIComponent(idOrName);
  const type = (await loadTypes(db, orgId)).find((t) => t.id === key || t.name === key || t.singular === key);
  if (!type) throw new ApiError(404, "not_found", "הטבלה לא נמצאה");
  return type;
}

export const publicType = (t: ObjectType) => ({
  id: t.id,
  name: t.name,
  singular: t.singular,
  title_field: t.titleField ?? null,
  stage_field: t.stageField ?? null,
  fields: t.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    required: f.required,
    options: f.options.map((o) => ({ value: o.value, label: o.label })),
    relation_type_id: f.relationTypeId ?? null,
  })),
});

export const publicRecord = (r: Row) => ({
  id: r.id,
  type_id: r.object_type_id,
  external_ref: r.external_ref ?? null,
  title: r.title,
  data: Object.fromEntries(Object.entries(r.data ?? {}).filter(([k]) => !k.startsWith("_"))), // "_" keys are the app's own
  owner_email: r.owner_email ?? null,
  lead_id: r.contact_id ?? null,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

async function memberEmails(db: Db, orgId: string): Promise<Set<string>> {
  const { data } = await db.from("memberships").select("users(email)").eq("org_id", orgId);
  return new Set((data ?? []).map((m: Row) => String(m.users?.email ?? "").toLowerCase()).filter(Boolean));
}

// Checks every value against its field's type and options. `null` clears a field.
export async function checkData(db: Db, orgId: string, type: ObjectType, input: unknown, opts: { requireAll: boolean }): Promise<Record<string, Value>> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ApiError(400, "invalid_body", "data חייב להיות אובייקט (מפתח שדה ← ערך)");
  const byKey = new Map(type.fields.map((f) => [f.key, f]));
  const out: Record<string, Value> = {};
  const problems: string[] = [];
  const unknown = Object.keys(input as object).filter((k) => !byKey.has(k));
  if (unknown.length) throw new ApiError(400, "unknown_field", `שדות לא קיימים בטבלה "${type.name}": ${unknown.join(", ")}`);
  let members: Set<string> | null = null;

  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const f = byKey.get(key)!;
    if (raw === null || raw === "") {
      out[key] = null;
      continue;
    }
    const bad = (why: string) => problems.push(`${f.label} (${key}): ${why}`);
    switch (f.type) {
      case "text":
      case "long_text":
      case "phone":
      case "email":
      case "url":
        if (typeof raw === "string" || typeof raw === "number") out[key] = String(raw).slice(0, f.type === "long_text" ? 20000 : 2000);
        else bad("צריך להיות טקסט");
        break;
      case "number":
      case "currency": {
        const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
        if (Number.isFinite(n)) out[key] = n;
        else bad("צריך להיות מספר");
        break;
      }
      case "date":
        if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw))) out[key] = raw;
        else bad("תאריך בפורמט YYYY-MM-DD");
        break;
      case "datetime":
        if (typeof raw === "string" && !Number.isNaN(Date.parse(raw))) out[key] = raw;
        else bad("תאריך ושעה בפורמט ISO");
        break;
      case "checkbox":
        if (typeof raw === "boolean") out[key] = raw;
        else bad("צריך להיות true / false");
        break;
      case "select":
        if (typeof raw === "string" && (!f.options.length || f.options.some((o) => o.value === raw))) out[key] = raw;
        else bad(`אחד מ: ${f.options.map((o) => o.value).join(", ")}`);
        break;
      case "multi_select":
        if (Array.isArray(raw) && raw.every((v) => typeof v === "string" && (!f.options.length || f.options.some((o) => o.value === v)))) out[key] = raw as string[];
        else bad(`מערך של: ${f.options.map((o) => o.value).join(", ")}`);
        break;
      case "relation": {
        if (typeof raw !== "string" || !UUID.test(raw)) {
          bad("מזהה רשומה");
          break;
        }
        const { data } = await db.from("records").select("id").eq("org_id", orgId).eq("id", raw).maybeSingle();
        if (data) out[key] = raw;
        else bad("הרשומה לא נמצאה");
        break;
      }
      case "contact": {
        if (typeof raw !== "string" || !UUID.test(raw)) {
          bad("מזהה ליד");
          break;
        }
        const { data } = await db.from("contacts").select("id").eq("org_id", orgId).eq("id", raw).maybeSingle();
        if (data) out[key] = raw;
        else bad("הליד לא נמצא");
        break;
      }
      case "user":
        members ??= await memberEmails(db, orgId);
        if (typeof raw === "string" && members.has(raw.toLowerCase())) out[key] = raw.toLowerCase();
        else bad("אימייל של איש צוות");
        break;
    }
  }
  if (opts.requireAll) {
    for (const f of type.fields) if (f.required && (out[f.key] === undefined || out[f.key] === null)) problems.push(`${f.label} (${f.key}): שדה חובה`);
  }
  if (problems.length) throw new ApiError(400, "invalid_value", problems.join(" · "));
  return out;
}

// Shared by create and update: resolves owner / lead link and returns the extra columns.
export async function recordExtras(db: Db, orgId: string, body: Record<string, unknown>): Promise<Row> {
  const extra: Row = {};
  if ("owner_email" in body) {
    if (body.owner_email === null) extra.owner_email = null;
    else if (typeof body.owner_email === "string" && (await memberEmails(db, orgId)).has(body.owner_email.toLowerCase())) extra.owner_email = body.owner_email.toLowerCase();
    else throw new ApiError(400, "unknown_owner", "owner_email חייב להיות אימייל של איש צוות");
  }
  if ("lead_id" in body) {
    if (body.lead_id === null) extra.contact_id = null;
    else {
      const ok = typeof body.lead_id === "string" && UUID.test(body.lead_id) && (await db.from("contacts").select("id").eq("org_id", orgId).eq("id", body.lead_id).maybeSingle()).data;
      if (!ok) throw new ApiError(400, "unknown_lead", "lead_id לא נמצא");
      extra.contact_id = body.lead_id;
    }
  }
  if ("external_ref" in body) {
    if (body.external_ref !== null && (typeof body.external_ref !== "string" || body.external_ref.length > 200)) throw new ApiError(400, "invalid_field", "external_ref חייב להיות טקסט");
    extra.external_ref = (body.external_ref as string | null)?.trim() || null;
  }
  return extra;
}

export const BODY_KEYS = new Set(["data", "owner_email", "lead_id", "external_ref"]);
export function rejectUnknownKeys(body: Record<string, unknown>) {
  const bad = Object.keys(body).filter((k) => !BODY_KEYS.has(k));
  if (bad.length) throw new ApiError(400, "unknown_field", `שדות לא מוכרים בבקשה: ${bad.join(", ")} (השדות של הטבלה נשלחים בתוך data)`);
}

// The database refuses a stage move that a stage gate blocks — surface that as a readable 409.
export function dbError(error: { message?: string; code?: string }): never {
  if (error.message?.startsWith("stage_gate:")) {
    let labels = "";
    try {
      labels = (JSON.parse(error.message.slice("stage_gate:".length)) as Row[]).map((m) => m.label).join(", ");
    } catch {
      // ignore
    }
    throw new ApiError(409, "stage_gate", `המעבר לשלב נחסם — חסר: ${labels || "דרישות שלב"}`);
  }
  if (error.code === "23505") throw new ApiError(409, "conflict", "external_ref כבר קיים בטבלה הזו");
  throw error;
}

export { recordTitle };
