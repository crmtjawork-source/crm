import { findContact } from "@/lib/server/apiLeads";
import { handle, leadsLevel, requireLevel, readJson, pageParams, nextCursor, ApiError } from "@/lib/server/apiAuth";

// GET  /api/v1/leads/:id/notes   the lead's notes, newest first
// POST /api/v1/leads/:id/notes   { "text": "…" } adds a note to the lead's timeline

export function GET(request: Request, route: RouteContext<"/api/v1/leads/[id]/notes">) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "read", "לידים");
    const id = (await findContact(ctx.db, ctx.orgId, (await route.params).id, "id")).id;
    const { limit, offset } = pageParams(new URL(request.url));
    const { data, error } = await ctx.db
      .from("activities")
      .select("id, text, created_at")
      .eq("org_id", ctx.orgId)
      .eq("contact_id", id)
      .eq("type", "note")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    return { data: data ?? [], next_cursor: nextCursor(offset, limit, (data ?? []).length) };
  });
}

export function POST(request: Request, route: RouteContext<"/api/v1/leads/[id]/notes">) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "write", "לידים");
    const id = (await findContact(ctx.db, ctx.orgId, (await route.params).id, "id")).id;
    const body = await readJson(request);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text || text.length > 5000) throw new ApiError(400, "invalid_body", "text חובה (עד 5000 תווים)");
    const { data, error } = await ctx.db
      .from("activities")
      .insert({ org_id: ctx.orgId, contact_id: id, type: "note", text: `🔌 ${ctx.keyName}: ${text}` })
      .select("id, text, created_at")
      .single();
    if (error) throw error;
    await ctx.db.from("contacts").update({ last_activity_at: new Date().toISOString() }).eq("id", id);
    return Response.json(data, { status: 201 });
  });
}
