import { handle, objectLevel, requireLevel, readJson, pageParams, nextCursor, ApiError } from "@/lib/server/apiAuth";
import { checkData, dbError, findType, publicRecord, recordExtras, recordTitle, rejectUnknownKeys } from "@/lib/server/apiObjects";

// GET  /api/v1/objects/:type/records   ?updated_since=ISO &external_ref= &q= &owner_email= &lead_id= &limit= &cursor=
// POST /api/v1/objects/:type/records   { data: {<field key>: value}, owner_email?, lead_id?, external_ref? }
//      With an external_ref that already exists, the record is updated instead of duplicated.
// :type = the table's id or its name.

export function GET(request: Request, route: RouteContext<"/api/v1/objects/[typeId]/records">) {
  return handle(request, async (ctx) => {
    const type = await findType(ctx.db, ctx.orgId, (await route.params).typeId);
    requireLevel(objectLevel(ctx.permissions, type.id), "read", `טבלת ${type.name}`);
    const url = new URL(request.url);
    const sp = url.searchParams;
    const { limit, offset } = pageParams(url);
    let query = ctx.db.from("records").select("*").eq("org_id", ctx.orgId).eq("object_type_id", type.id);
    const since = sp.get("updated_since");
    if (since) {
      if (Number.isNaN(Date.parse(since))) throw new ApiError(400, "invalid_param", "updated_since חייב להיות תאריך ISO");
      query = query.gte("updated_at", new Date(since).toISOString());
    }
    if (sp.get("external_ref")) query = query.eq("external_ref", sp.get("external_ref")!);
    if (sp.get("owner_email")) query = query.ilike("owner_email", sp.get("owner_email")!);
    if (sp.get("lead_id")) query = query.eq("contact_id", sp.get("lead_id")!);
    if (sp.get("q")) query = query.ilike("title", `%${sp.get("q")!.replace(/[%_]/g, "")}%`);
    const { data, error } = await query.order("updated_at", { ascending: true }).order("id").range(offset, offset + limit - 1);
    if (error) throw error;
    return { data: (data ?? []).map(publicRecord), next_cursor: nextCursor(offset, limit, (data ?? []).length) };
  });
}

export function POST(request: Request, route: RouteContext<"/api/v1/objects/[typeId]/records">) {
  return handle(request, async (ctx) => {
    const type = await findType(ctx.db, ctx.orgId, (await route.params).typeId);
    requireLevel(objectLevel(ctx.permissions, type.id), "write", `טבלת ${type.name}`);
    const body = await readJson(request);
    rejectUnknownKeys(body);
    const extra = await recordExtras(ctx.db, ctx.orgId, body);

    const ref = extra.external_ref as string | undefined;
    if (ref) {
      const { data: existing } = await ctx.db.from("records").select("*").eq("object_type_id", type.id).eq("external_ref", ref).maybeSingle();
      if (existing) {
        const patch = await checkData(ctx.db, ctx.orgId, type, body.data ?? {}, { requireAll: false });
        const data = { ...existing.data };
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) delete data[k];
          else data[k] = v;
        }
        const { data: row, error } = await ctx.db.from("records").update({ ...extra, data, title: recordTitle(type, data) }).eq("id", existing.id).select("*").single();
        if (error) dbError(error);
        return Response.json({ ...publicRecord(row!), created: false }, { status: 200 });
      }
    }

    const clean = await checkData(ctx.db, ctx.orgId, type, body.data ?? {}, { requireAll: true });
    const data = Object.fromEntries(Object.entries(clean).filter(([, v]) => v !== null));
    const { data: row, error } = await ctx.db
      .from("records")
      .insert({ org_id: ctx.orgId, object_type_id: type.id, title: recordTitle(type, data), data, ...extra })
      .select("*")
      .single();
    if (error) dbError(error);
    return Response.json({ ...publicRecord(row!), created: true }, { status: 201 });
  });
}
