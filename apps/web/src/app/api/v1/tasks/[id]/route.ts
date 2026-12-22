import { handle, leadsLevel, requireLevel, readJson, ApiError } from "@/lib/server/apiAuth";
import { publicTask, taskChanges, TASK_COLUMNS } from "@/lib/server/apiTasks";

// GET   /api/v1/tasks/:id
// PATCH /api/v1/tasks/:id   any of { title, assignee, due_date, due_time, done }  (null clears assignee / due_date / due_time)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function find(ctx: Parameters<Parameters<typeof handle>[1]>[0], id: string) {
  if (!UUID.test(id)) throw new ApiError(404, "not_found", "המשימה לא נמצאה");
  const { data } = await ctx.db.from("tasks").select(TASK_COLUMNS).eq("org_id", ctx.orgId).eq("id", id).maybeSingle();
  if (!data) throw new ApiError(404, "not_found", "המשימה לא נמצאה");
  return data;
}

export function GET(request: Request, route: RouteContext<"/api/v1/tasks/[id]">) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "read", "משימות");
    return publicTask(await find(ctx, (await route.params).id));
  });
}

export function PATCH(request: Request, route: RouteContext<"/api/v1/tasks/[id]">) {
  return handle(request, async (ctx) => {
    requireLevel(leadsLevel(ctx.permissions), "write", "משימות");
    const current = await find(ctx, (await route.params).id);
    const changes = await taskChanges(ctx.db, ctx.orgId, await readJson(request), current);
    if (!Object.keys(changes).length) throw new ApiError(400, "invalid_body", "אין שדות לעדכון");
    const { data, error } = await ctx.db.from("tasks").update(changes).eq("id", current.id).select(TASK_COLUMNS).single();
    if (error) throw error;
    return publicTask(data);
  });
}
