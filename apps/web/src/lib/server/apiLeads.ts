import "server-only";
import type { Db } from "./supabaseAdmin";
import { ApiError } from "./apiAuth";
import { toLocalPhone } from "./phone";

// Shared by the /api/v1 lead routes: how a lead looks to an API client, and how a change to one is applied.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export type PublicLead = {
  id: string;
  external_ref: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  source: string | null;
  tags: string[];
  fields: Record<string, unknown>;
  owner_email: string | null;
  status: string | null;
  campaign_id: string | null;
  deal: { id: string; pipeline: string; stage: string; status: string; value: number | null } | null;
  created_at: string;
  updated_at: string;
  last_activity_at: string | null;
};

// Adds each lead's current deal (the open one, else the latest) with readable pipeline / stage names.
export async function serializeLeads(db: Db, orgId: string, rows: Row[]): Promise<PublicLead[]> {
  const ids = rows.map((r) => r.id);
  const deals = new Map<string, Row>();
  if (ids.length) {
    const { data } = await db.from("opportunities").select("id, contact_id, pipeline_id, stage_id, status, value, created_at").eq("org_id", orgId).in("contact_id", ids);
    for (const o of data ?? []) {
      const cur = deals.get(o.contact_id);
      if (!cur || (cur.status !== "open" && (o.status === "open" || o.created_at > cur.created_at))) deals.set(o.contact_id, o);
    }
  }
  const stageIds = [...new Set([...deals.values()].map((d) => d.stage_id))];
  const pipelineIds = [...new Set([...deals.values()].map((d) => d.pipeline_id))];
  const stageName = new Map<string, string>();
  const pipelineName = new Map<string, string>();
  if (stageIds.length) {
    const { data } = await db.from("stages").select("id, name").in("id", stageIds);
    for (const s of data ?? []) stageName.set(s.id, s.name);
    const { data: p } = await db.from("pipelines").select("id, name").in("id", pipelineIds);
    for (const x of p ?? []) pipelineName.set(x.id, x.name);
  }
  return rows.map((r) => {
    const d = deals.get(r.id);
    return {
      id: r.id,
      external_ref: r.external_ref ?? null,
      name: r.name,
      phone: r.phone ?? null,
      email: r.email ?? null,
      source: r.source ?? null,
      tags: r.tags ?? [],
      fields: r.fields ?? {},
      owner_email: r.owner_email ?? null,
      status: r.handling_status ?? null,
      campaign_id: r.campaign_id ?? null,
      deal: d
        ? { id: d.id, pipeline: pipelineName.get(d.pipeline_id) ?? d.pipeline_id, stage: stageName.get(d.stage_id) ?? d.stage_id, status: d.status, value: d.value ?? null }
        : null,
      created_at: r.created_at,
      updated_at: r.updated_at,
      last_activity_at: r.last_activity_at ?? null,
    };
  });
}

const str = (v: unknown, field: string, max = 500): string | null => {
  if (v === null) return null;
  if (typeof v !== "string") throw new ApiError(400, "invalid_field", `${field} חייב להיות טקסט`);
  const t = v.trim();
  if (t.length > max) throw new ApiError(400, "invalid_field", `${field} ארוך מדי`);
  return t || null;
};

function tagList(v: unknown, field: string): string[] {
  if (!Array.isArray(v) || v.some((t) => typeof t !== "string")) throw new ApiError(400, "invalid_field", `${field} חייב להיות מערך של טקסטים`);
  return [...new Set((v as string[]).map((t) => t.trim()).filter(Boolean))].slice(0, 50);
}

// Custom lead fields: name → text value. A null value removes the field.
function fieldValues(v: unknown): Record<string, string | null> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ApiError(400, "invalid_field", "fields חייב להיות אובייקט");
  const out: Record<string, string | null> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (val === null) out[k] = null;
    else if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") out[k] = String(val).slice(0, 2000);
    else throw new ApiError(400, "invalid_field", `הערך של השדה "${k}" חייב להיות טקסט, מספר או כן/לא`);
  }
  return out;
}

async function assertMember(db: Db, orgId: string, email: string): Promise<string> {
  const { data } = await db.from("memberships").select("users(email)").eq("org_id", orgId);
  const hit = (data ?? []).map((m: Row) => String(m.users?.email ?? "").toLowerCase()).find((e) => e === email.toLowerCase());
  if (!hit) throw new ApiError(400, "unknown_owner", `${email} אינו איש צוות בעסק`);
  return hit;
}

// Turns a request body into the columns to write. Unknown keys are rejected so a typo never passes silently.
export async function leadChanges(db: Db, orgId: string, body: Record<string, unknown>, existing?: Row): Promise<{ update: Row; fieldNames: string[] }> {
  const allowed = new Set(["name", "phone", "email", "tags", "add_tags", "fields", "owner_email", "external_ref", "source"]);
  const unknown = Object.keys(body).filter((k) => !allowed.has(k));
  if (unknown.length) throw new ApiError(400, "unknown_field", `שדות לא מוכרים: ${unknown.join(", ")}`);
  const update: Row = {};
  if ("name" in body) {
    const name = str(body.name, "name", 200);
    if (!name) throw new ApiError(400, "invalid_field", "name לא יכול להיות ריק");
    update.name = name;
  }
  if ("phone" in body) update.phone = toLocalPhone(str(body.phone, "phone", 40));
  if ("email" in body) update.email = str(body.email, "email", 200);
  if ("external_ref" in body) update.external_ref = str(body.external_ref, "external_ref", 200);
  if ("source" in body) update.source = str(body.source, "source", 100);
  if ("tags" in body) update.tags = tagList(body.tags, "tags");
  if ("add_tags" in body) update.tags = [...new Set([...(update.tags ?? existing?.tags ?? []), ...tagList(body.add_tags, "add_tags")])];
  if ("owner_email" in body) update.owner_email = body.owner_email === null ? null : await assertMember(db, orgId, str(body.owner_email, "owner_email", 200) ?? "");
  let fieldNames: string[] = [];
  if ("fields" in body) {
    const incoming = fieldValues(body.fields);
    const merged: Row = { ...(existing?.fields ?? {}) };
    for (const [k, v] of Object.entries(incoming)) {
      if (v === null) delete merged[k];
      else merged[k] = v;
    }
    update.fields = merged;
    fieldNames = Object.entries(incoming).filter(([, v]) => v !== null).map(([k]) => k);
  }
  return { update, fieldNames };
}

// New custom field names show up in the lead card's field list.
export async function registerFieldNames(db: Db, orgId: string, names: string[]) {
  if (!names.length) return;
  await db.from("contact_field_defs").upsert(names.map((name) => ({ org_id: orgId, name })), { onConflict: "org_id,name", ignoreDuplicates: true });
}

// A lead by CRM id, or by "ref:<external_ref>".
export async function findContact(db: Db, orgId: string, idOrRef: string, columns = "*"): Promise<Row> {
  const id = decodeURIComponent(idOrRef);
  const q = db.from("contacts").select(columns).eq("org_id", orgId);
  const byRef = id.startsWith("ref:");
  if (!byRef && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new ApiError(404, "not_found", "הליד לא נמצא");
  const { data } = await (byRef ? q.eq("external_ref", id.slice(4)) : q.eq("id", id)).maybeSingle();
  if (!data) throw new ApiError(404, "not_found", "הליד לא נמצא");
  return data as unknown as Row;
}
