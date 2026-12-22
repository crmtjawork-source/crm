import { handle, leadsLevel } from "@/lib/server/apiAuth";

// Who this key (or connected team member) is and what it may do — the first call a new integration makes.
export function GET(request: Request) {
  return handle(request, async (ctx) => {
    const { data: org } = await ctx.db.from("organizations").select("name").eq("id", ctx.orgId).maybeSingle();
    // leads_scope: all | own_unassigned | own | none — the leads this member can see at all.
    return {
      ...(ctx.user ? { user: { name: ctx.user.name, email: ctx.user.email, role: ctx.user.role, leads_scope: ctx.user.leadsScope } } : { key: ctx.keyName }),
      organization: org?.name ?? null,
      permissions: { leads: leadsLevel(ctx.permissions), objects: ctx.permissions.objects ?? {} },
    };
  });
}
