import { after } from "next/server";
import { handle, leadsLevel, requireLevel, readJson, pageParams, nextCursor, ApiError } from "@/lib/server/apiAuth";
import { leadChanges, registerFieldNames, serializeLeads } from "@/lib/server/apiLeads";
import { upsertInboundLead } from "@/lib/server/leads";
import { triggerAutomations } from "@/lib/server/automations";
import { sendPendingPushes } from "@/lib/server/push";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import { normalizePhone } from "@/lib/server/phone";

// GET  /api/v1/leads   ?updated_since=ISO &phone= &email= &external_ref= &q= &owner_email= &limit= &cursor=
// POST /api/v1/leads   create a lead, or update the one that matches (external_ref, then phone, then email)
//                      run_automations:false skips the "new lead" automations (a lead an agent adds by hand, not an incoming one)

export function GET(request: Request) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "read", "לידים");
    const url = new URL(request.url);
    const sp = url.searchParams;
    const { limit, offset } = pageParams(url);
    let query = ctx.db.from("contacts").select("*").eq("org_id", ctx.orgId);
    const since = sp.get("updated_since");
    if (since) {
      if (Number.isNaN(Date.parse(since))) throw new ApiError(400, "invalid_param", "updated_since חייב להיות תאריך ISO");
      query = query.gte("updated_at", new Date(since).toISOString());
    }
    const phone = normalizePhone(sp.get("phone") ?? undefined);
    if (sp.get("phone")) query = query.eq("phone_digits", phone ?? "none");
    if (sp.get("email")) query = query.ilike("email", sp.get("email")!);
    if (sp.get("external_ref")) query = query.eq("external_ref", sp.get("external_ref")!);
    if (sp.get("owner_email")) query = query.ilike("owner_email", sp.get("owner_email")!);
    if (sp.get("q")) query = query.ilike("name", `%${sp.get("q")!.replace(/[%_]/g, "")}%`);
    const { data, error } = await query.order("updated_at", { ascending: true }).order("id").range(offset, offset + limit - 1);
    if (error) throw error;
    const rows = data ?? [];
    return { data: await serializeLeads(ctx.db, ctx.orgId, rows), next_cursor: nextCursor(offset, limit, rows.length) };
  });
}

export function POST(request: Request) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "write", "לידים");
    const { run_automations: runAutomations, ...body } = await readJson(request);
    if (runAutomations !== undefined && typeof runAutomations !== "boolean") throw new ApiError(400, "invalid_field", "run_automations חייב להיות true/false");
    const { update, fieldNames } = await leadChanges(ctx.db, ctx.orgId, body);
    const name = typeof update.name === "string" ? update.name : undefined;
    const phone = update.phone as string | undefined;
    const email = update.email as string | undefined;
    if (!name && !phone && !email) throw new ApiError(400, "invalid_body", "ליד צריך לפחות שם, טלפון או אימייל");

    // Same external id → the same lead: update it instead of creating a second one.
    const ref = update.external_ref as string | undefined;
    if (ref) {
      const { data: byRef } = await ctx.db.from("contacts").select("*").eq("org_id", ctx.orgId).eq("external_ref", ref).maybeSingle();
      if (byRef) {
        const changes = await leadChanges(ctx.db, ctx.orgId, body, byRef);
        const { data, error } = await ctx.db.from("contacts").update(changes.update).eq("id", byRef.id).select("*").single();
        if (error) throw error;
        await registerFieldNames(ctx.db, ctx.orgId, changes.fieldNames);
        const [lead] = await serializeLeads(ctx.db, ctx.orgId, [data]);
        return Response.json({ ...lead, created: false }, { status: 200 });
      }
    }

    const { contactId, created } = await upsertInboundLead(ctx.db, ctx.orgId, {
      name,
      phone,
      email,
      // A member who only sees their own leads owns what they add (as the row would otherwise be hidden from them).
      ownerEmail: ctx.user && ctx.user.leadsScope !== "all" ? ctx.user.email : undefined,
      source: (update.source as string | undefined) ?? "API",
      fields: Object.fromEntries(Object.entries((update.fields ?? {}) as Record<string, string>)),
      tags: (update.tags as string[] | undefined) ?? [],
    });
    // Columns upsertInboundLead doesn't know about.
    const extra: Record<string, unknown> = {};
    if (ref) extra.external_ref = ref;
    if ("owner_email" in update) extra.owner_email = update.owner_email;
    if (Object.keys(extra).length) await ctx.db.from("contacts").update(extra).eq("id", contactId);
    await registerFieldNames(ctx.db, ctx.orgId, fieldNames);
    after(() => sendPendingPushes(supabaseAdmin()));
    if (created && runAutomations !== false) after(() => triggerAutomations(supabaseAdmin(), ctx.orgId, "new_contact", contactId, { source: "api" }));
    const { data: row } = await ctx.db.from("contacts").select("*").eq("id", contactId).single();
    const [lead] = await serializeLeads(ctx.db, ctx.orgId, [row]);
    return Response.json({ ...lead, created }, { status: created ? 201 : 200 });
  });
}
