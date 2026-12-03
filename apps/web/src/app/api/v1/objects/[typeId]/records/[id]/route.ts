import { handle, objectLevel, requireLevel, readJson, ApiError } from "@/lib/server/apiAuth";
import { checkData, dbError, findType, publicRecord, recordExtras, recordTitle, rejectUnknownKeys } from "@/lib/server/apiObjects";

// GET   /api/v1/objects/:type/records/:id   (:id = the CRM id, or "ref:<external_ref>")
// PATCH /api/v1/objects/:type/records/:id   { data: {…changed fields; null clears}, owner_email?, lead_id?, external_ref? }

async function findRecord(ctx: Parameters<Parameters<typeof handle>[1]>[0], typeId: string, rawId: string) {
  const id = decodeURIComponent(rawId);
  const q = ctx.db.from("records").select("*").eq("org_id", ctx.orgId).eq("object_type_id", typeId);
  const byRef = id.startsWith("ref:");
  if (!byRef && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new ApiError(404, "not_found", "הרשומה לא נמצאה");
  const { data } = await (byRef ? q.eq("external_ref", id.slice(4)) : q.eq("id", id)).maybeSingle();
  if (!data) throw new ApiError(404, "not_found", "הרשומה לא נמצאה");
  return data;
}

export function GET(request: Request, route: RouteContext<"/api/v1/objects/[typeId]/records/[id]">) {
  return handle(request, async (ctx) => {
    const { typeId, id } = await route.params;
    const type = await findType(ctx.db, ctx.orgId, typeId);
    requireLevel(objectLevel(ctx.permissions, type.id), "read", `טבלת ${type.name}`);
    return publicRecord(await findRecord(ctx, type.id, id));
  });
}

export function PATCH(request: Request, route: RouteContext<"/api/v1/objects/[typeId]/records/[id]">) {
  return handle(request, async (ctx) => {
    const { typeId, id } = await route.params;
    const type = await findType(ctx.db, ctx.orgId, typeId);
    requireLevel(objectLevel(ctx.permissions, type.id), "write", `טבלת ${type.name}`);
    const existing = await findRecord(ctx, type.id, id);
    const body = await readJson(request);
    rejectUnknownKeys(body);
    const extra = await recordExtras(ctx.db, ctx.orgId, body);
    const update: Record<string, unknown> = { ...extra };
    if ("data" in body) {
      const patch = await checkData(ctx.db, ctx.orgId, type, body.data, { requireAll: false });
      const data = { ...existing.data };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete data[k];
        else data[k] = v;
      }
      // A required field can't be cleared.
      for (const f of type.fields) if (f.required && (data[f.key] === undefined || data[f.key] === null)) throw new ApiError(400, "invalid_value", `${f.label} (${f.key}): שדה חובה`);
      update.data = data;
      update.title = recordTitle(type, data);
    }
    if (!Object.keys(update).length) throw new ApiError(400, "invalid_body", "אין מה לעדכן");
    const { data: row, error } = await ctx.db.from("records").update(update).eq("id", existing.id).select("*").single();
    if (error) dbError(error);
    return publicRecord(row!);
  });
}
