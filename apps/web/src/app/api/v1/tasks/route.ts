import { handle, tasksLevel, requireLevel, readJson, pageParams, nextCursor, ApiError } from "@/lib/server/apiAuth";
import { findContact } from "@/lib/server/apiLeads";
import { memberName, publicTask, taskChanges, TASK_COLUMNS } from "@/lib/server/apiTasks";

// Tasks follow the key's "leads" permission; a member sees the tasks their role allows (read to list, write to create / change).
// GET  /api/v1/tasks   ?lead_id= &assignee=<name, email, or "me"> &done=true|false (default false) &due_until=YYYY-MM-DD (inclusive, so overdue ones are included) &limit= &cursor=
// POST /api/v1/tasks   { title, lead_id?, assignee?, due_date?, due_time? }

export function GET(request: Request) {
  return handle(request, async (ctx) => {
    requireLevel(tasksLevel(ctx), "read", "משימות");
    const url = new URL(request.url);
    const sp = url.searchParams;
    const { limit, offset } = pageParams(url);
    let query = ctx.db.from("tasks").select(TASK_COLUMNS).eq("org_id", ctx.orgId).eq("done", sp.get("done") === "true");
    if (sp.get("lead_id")) query = query.eq("contact_id", (await findContact(ctx.db, ctx.orgId, sp.get("lead_id")!, "id")).id);
    if (sp.get("assignee")) {
      query = query.eq("assignee", await memberName(ctx.db, ctx.orgId, sp.get("assignee")!, ctx.user));
    }
    const until = sp.get("due_until");
    if (until) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new ApiError(400, "invalid_param", "due_until חייב להיות YYYY-MM-DD");
      query = query.lte("due_date", until);
    }
    const { data, error } = await query.order("due_date", { ascending: true, nullsFirst: false }).order("id").range(offset, offset + limit - 1);
    if (error) throw error;
    return { data: (data ?? []).map(publicTask), next_cursor: nextCursor(offset, limit, (data ?? []).length) };
  });
}

export function POST(request: Request) {
  return handle(request, async (ctx) => {
    requireLevel(tasksLevel(ctx), "write", "משימות");
    const body = await readJson(request);
    if (typeof body.title !== "string" || !body.title.trim()) throw new ApiError(400, "invalid_body", "title חובה");
    const { lead_id, ...rest } = body;
    // As in the app: a member's new task is theirs unless they say otherwise (null = nobody).
    if (ctx.user && rest.assignee === undefined) rest.assignee = "me";
    const changes = await taskChanges(ctx.db, ctx.orgId, rest, ctx.user);
    const contactId = lead_id ? (await findContact(ctx.db, ctx.orgId, String(lead_id), "id")).id : null;
    const { data, error } = await ctx.db
      .from("tasks")
      .insert({ org_id: ctx.orgId, contact_id: contactId, ...changes })
      .select(TASK_COLUMNS)
      .single();
    if (error) throw error;
    return Response.json(publicTask(data), { status: 201 });
  });
}
