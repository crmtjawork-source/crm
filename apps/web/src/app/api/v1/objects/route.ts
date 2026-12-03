import { handle } from "@/lib/server/apiAuth";
import { loadTypes, publicType } from "@/lib/server/apiObjects";
import { objectLevel } from "@/lib/server/apiAuth";

// GET /api/v1/objects — the tables this key can read, with their fields (keys, types, select options).
// The first thing to call when mapping another tool's fields onto the CRM.
export function GET(request: Request) {
  return handle(request, async (ctx) => {
    const types = (await loadTypes(ctx.db, ctx.orgId)).filter((t) => objectLevel(ctx.permissions, t.id) !== "none");
    return { data: types.map((t) => ({ ...publicType(t), access: objectLevel(ctx.permissions, t.id) })) };
  });
}
