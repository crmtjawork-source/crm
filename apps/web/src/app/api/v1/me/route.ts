import { handle, leadsLevel } from "@/lib/server/apiAuth";

// Who this key is and what it may do — the first call a new integration makes.
export function GET(request: Request) {
  return handle(request, async (ctx) => {
    const { data: org } = await ctx.db.from("organizations").select("name").eq("id", ctx.orgId).maybeSingle();
    return {
      key: ctx.keyName,
      organization: org?.name ?? null,
      permissions: { leads: leadsLevel(ctx.permissions), objects: ctx.permissions.objects ?? {} },
    };
  });
}
