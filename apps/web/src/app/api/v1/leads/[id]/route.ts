import { handle, leadsLevel, requireLevel, readJson, ApiError } from "@/lib/server/apiAuth";
import { findContact, leadChanges, registerFieldNames, serializeLeads } from "@/lib/server/apiLeads";

// GET   /api/v1/leads/:id   (:id = the CRM id, or "ref:<external_ref>")
// PATCH /api/v1/leads/:id   name, phone, email, tags, add_tags, fields (merged; null removes), owner_email, external_ref, source

export function GET(request: Request, route: RouteContext<"/api/v1/leads/[id]">) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "read", "לידים");
    const { id } = await route.params;
    const [lead] = await serializeLeads(ctx.db, ctx.orgId, [await findContact(ctx.db, ctx.orgId, id)]);
    return lead;
  });
}

export function PATCH(request: Request, route: RouteContext<"/api/v1/leads/[id]">) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "write", "לידים");
    const { id } = await route.params;
    const existing = await findContact(ctx.db, ctx.orgId, id);
    const body = await readJson(request);
    const { update, fieldNames } = await leadChanges(ctx.db, ctx.orgId, body, existing);
    if (!Object.keys(update).length) throw new ApiError(400, "invalid_body", "אין שדות לעדכון");
    const { data, error } = await ctx.db.from("contacts").update(update).eq("id", existing.id).select("*").single();
    if (error) {
      if (error.code === "23505") throw new ApiError(409, "conflict", "external_ref כבר משויך לליד אחר");
      throw error;
    }
    await registerFieldNames(ctx.db, ctx.orgId, fieldNames);
    const [lead] = await serializeLeads(ctx.db, ctx.orgId, [data]);
    return lead;
  });
}
