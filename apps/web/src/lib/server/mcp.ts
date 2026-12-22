import "server-only";
import { GET as leadsList, POST as leadCreate } from "@/app/api/v1/leads/route";
import { GET as leadGet, PATCH as leadPatch } from "@/app/api/v1/leads/[id]/route";
import { GET as leadNotes, POST as noteCreate } from "@/app/api/v1/leads/[id]/notes/route";
import { GET as tasksList, POST as taskCreate } from "@/app/api/v1/tasks/route";
import { PATCH as taskPatch } from "@/app/api/v1/tasks/[id]/route";
import { GET as objectTypes } from "@/app/api/v1/objects/route";
import { GET as recordsList } from "@/app/api/v1/objects/[typeId]/records/route";
import { GET as recordGet, PATCH as recordPatch } from "@/app/api/v1/objects/[typeId]/records/[id]/route";
import { GET as whoAmI } from "@/app/api/v1/me/route";

// MCP (Model Context Protocol) tools for the CRM — stage 1: read; stage 2: careful writes.
//
// Every tool calls the matching /api/v1 route handler in-process with the caller's own credentials (a team
// member's OAuth token, or an API key), so there is a single source of truth: the same permissions (leads / per-table read or write), rate limit, audit log,
// serialization and error messages as the public REST API. Nothing here reads the database directly.
//
// Write tools are marked readOnlyHint:false, so Claude clients ask the user before running them, and they also
// need a key with write permission. Deliberately NOT exposed: deleting anything, sending messages to leads,
// and moving a lead's deal between pipeline stages (that triggers client-facing automations and stage gates
// that run in the browser today).

type Args = Record<string, unknown>;
type Handler = (request: Request, ctx: never) => Promise<Response> | Response;

export type McpTool = {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  annotations: { title: string; readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: false };
  run: (args: Args, auth: string) => Promise<Response>;
};

const ORIGIN = "https://mcp.internal";

function param(args: Args, key: string): string | undefined {
  const v = args[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function call(handler: Handler, path: string, query: Record<string, string | undefined>, auth: string, params?: Record<string, string>, send?: { method: "POST" | "PATCH"; body: unknown }) {
  const url = new URL(path, ORIGIN);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
  const request = new Request(url, {
    method: send?.method ?? "GET",
    headers: { authorization: auth, ...(send ? { "content-type": "application/json" } : {}) },
    body: send ? JSON.stringify(send.body) : undefined,
  });
  const route = params ? { params: Promise.resolve(params) } : undefined;
  return Promise.resolve(handler(request, route as never));
}

// MCP responses go straight into the model's context: keep pages small.
function limitOf(args: Args, fallback = 20): string {
  const n = Number(args.limit);
  return String(Number.isInteger(n) && n > 0 ? Math.min(n, 50) : fallback);
}

const paging = {
  limit: { type: "integer", description: "מספר תוצאות (ברירת מחדל 20, מקסימום 50)" },
  cursor: { type: "string", description: "מזהה העמוד הבא — הערך next_cursor מהתשובה הקודמת" },
};

const READ = (title: string) => ({ title, readOnlyHint: true, openWorldHint: false as const });
// Writes: never destructive unless it overwrites existing values (then say so).
const WRITE = (title: string, o: { overwrites?: boolean; idempotent?: boolean } = {}) => ({
  title,
  readOnlyHint: false,
  destructiveHint: !!o.overwrites,
  idempotentHint: !!o.idempotent,
  openWorldHint: false as const,
});

// Only the keys the model actually passed (so an omitted field is never sent as null / empty).
function pick(args: Args, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (args[k] !== undefined) out[k] = args[k];
  return out;
}

const taskProps = {
  title: { type: "string", description: "מה לעשות" },
  assignee: { type: "string", description: "שם או אימייל של איש צוות, או me. במשימה חדשה בחיבור אישי ברירת המחדל היא המשתמש המחובר" },
  due_date: { type: "string", description: "תאריך יעד YYYY-MM-DD" },
  due_time: { type: "string", description: "שעה HH:MM (דורש due_date)" },
};
const leadProps = {
  name: { type: "string" },
  phone: { type: "string", description: "בכל פורמט; נשמר כ-05XXXXXXXX" },
  email: { type: "string" },
  add_tags: { type: "array", items: { type: "string" }, description: "תגיות להוסיף (בלי למחוק קיימות)" },
  fields: { type: "object", description: "שדות מותאמים של הליד: שם→ערך (null מסיר שדה). ממוזג עם הקיימים", additionalProperties: true },
  owner_email: { type: "string", description: "אימייל איש צוות שיהיה האחראי" },
};

export const TOOLS: McpTool[] = [
  {
    name: "whoami",
    description: "מי מחובר ומה מותר לו: שם איש הצוות (או המפתח), הארגון, אילו לידים הוא רואה והרשאות לכל טבלה. כדאי לקרוא ראשון.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ("מי מחובר"),
    run: (_a, auth) => call(whoAmI, "/api/v1/me", {}, auth),
  },
  {
    name: "search_leads",
    description:
      "חיפוש לידים ב-CRM. אפשר לחפש לפי שם (q), טלפון (בכל פורמט: 05…, 972…, +972…), אימייל, בעלים או זמן עדכון אחרון. " +
      "לכל ליד חוזרים פרטי קשר, מקור, תגיות, שדות מותאמים ועסקה נוכחית (צינור ושלב). בלי פרמטרים מחזיר את הלידים הוותיקים ביותר לפי עדכון — כדי לראות את האחרונים השתמשו ב-updated_since.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "חלק מהשם" },
        phone: { type: "string", description: "מספר טלפון מלא" },
        email: { type: "string", description: "כתובת אימייל מדויקת" },
        owner_email: { type: "string", description: "אימייל הנציג האחראי" },
        updated_since: { type: "string", description: "תאריך ISO, למשל 2026-12-01 — רק לידים שעודכנו מאז" },
        ...paging,
      },
    },
    annotations: READ("חיפוש לידים"),
    run: (a, auth) =>
      call(
        leadsList,
        "/api/v1/leads",
        {
          q: param(a, "q"),
          phone: param(a, "phone"),
          email: param(a, "email"),
          owner_email: param(a, "owner_email"),
          updated_since: param(a, "updated_since"),
          limit: limitOf(a),
          cursor: param(a, "cursor"),
        },
        auth
      ),
  },
  {
    name: "get_lead",
    description: "ליד אחד לפי מזהה ה-CRM (או ref:<מזהה חיצוני>), עם כל השדות והעסקה הנוכחית.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "מזהה הליד (uuid)" } }, required: ["id"] },
    annotations: READ("פרטי ליד"),
    run: (a, auth) => call(leadGet, `/api/v1/leads/${encodeURIComponent(param(a, "id") ?? "")}`, {}, auth, { id: param(a, "id") ?? "" }),
  },
  {
    name: "get_lead_notes",
    description: "הערות ציר הזמן של ליד, מהחדשה לישנה.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "מזהה הליד (uuid)" }, ...paging }, required: ["id"] },
    annotations: READ("הערות על ליד"),
    run: (a, auth) =>
      call(leadNotes, `/api/v1/leads/${encodeURIComponent(param(a, "id") ?? "")}/notes`, { limit: limitOf(a), cursor: param(a, "cursor") }, auth, {
        id: param(a, "id") ?? "",
      }),
  },
  {
    name: "list_tables",
    description: "הטבלאות הדינמיות ב-CRM (לקוחות, נכסים וכו') עם השדות שלהן, סוגי השדות ואפשרויות הבחירה. מחזיר רק טבלאות שיש אליהן הרשאה.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ("רשימת טבלאות"),
    run: (_a, auth) => call(objectTypes, "/api/v1/objects", {}, auth),
  },
  {
    name: "list_records",
    description: "רשומות בטבלה (לקוחות, נכסים…). table = שם הטבלה או המזהה שלה מ-list_tables. אפשר לסנן לפי כותרת (q), בעלים, ליד מקושר או זמן עדכון.",
    inputSchema: {
      type: "object",
      properties: {
        table: { type: "string", description: "שם הטבלה או מזהה" },
        q: { type: "string", description: "חלק מהכותרת" },
        owner_email: { type: "string" },
        lead_id: { type: "string", description: "מזהה ליד — רק רשומות המקושרות אליו" },
        updated_since: { type: "string", description: "תאריך ISO" },
        ...paging,
      },
      required: ["table"],
    },
    annotations: READ("רשומות בטבלה"),
    run: (a, auth) =>
      call(
        recordsList,
        `/api/v1/objects/${encodeURIComponent(param(a, "table") ?? "")}/records`,
        {
          q: param(a, "q"),
          owner_email: param(a, "owner_email"),
          lead_id: param(a, "lead_id"),
          updated_since: param(a, "updated_since"),
          limit: limitOf(a),
          cursor: param(a, "cursor"),
        },
        auth,
        { typeId: param(a, "table") ?? "" }
      ),
  },
  {
    name: "get_record",
    description: "רשומה אחת בטבלה לפי מזהה (או ref:<מזהה חיצוני>).",
    inputSchema: {
      type: "object",
      properties: { table: { type: "string", description: "שם הטבלה או מזהה" }, id: { type: "string", description: "מזהה הרשומה" } },
      required: ["table", "id"],
    },
    annotations: READ("פרטי רשומה"),
    run: (a, auth) =>
      call(
        recordGet,
        `/api/v1/objects/${encodeURIComponent(param(a, "table") ?? "")}/records/${encodeURIComponent(param(a, "id") ?? "")}`,
        {},
        auth,
        { typeId: param(a, "table") ?? "", id: param(a, "id") ?? "" }
      ),
  },

  {
    name: "list_tasks",
    description: "משימות פתוחות (done=true לסגורות), מהקרובה למאוחרת. אפשר לסנן לפי ליד, איש צוות, או due_until (כולל באיחור). assignee=me הוא המשתמש המחובר. למשל 'מה יש לי היום': assignee=me + due_until=היום.",
    inputSchema: {
      type: "object",
      properties: {
        lead_id: { type: "string" },
        assignee: { type: "string", description: "שם או אימייל של איש צוות, או me" },
        done: { type: "boolean", description: "true = משימות שבוצעו" },
        due_until: { type: "string", description: "YYYY-MM-DD, כולל — מחזיר גם משימות באיחור" },
        ...paging,
      },
    },
    annotations: READ("רשימת משימות"),
    run: (a, auth) =>
      call(
        tasksList,
        "/api/v1/tasks",
        { lead_id: param(a, "lead_id"), assignee: param(a, "assignee"), done: a.done === true ? "true" : undefined, due_until: param(a, "due_until"), limit: limitOf(a), cursor: param(a, "cursor") },
        auth
      ),
  },
  {
    name: "add_note",
    description: "מוסיף הערה לציר הזמן של ליד (מסומנת בשם מי שמחובר). לא שולח כלום ללקוח.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "מזהה הליד" }, text: { type: "string", description: "תוכן ההערה (עד 5000 תווים)" } }, required: ["id", "text"] },
    annotations: WRITE("הוספת הערה"),
    run: (a, auth) =>
      call(noteCreate, `/api/v1/leads/${encodeURIComponent(param(a, "id") ?? "")}/notes`, {}, auth, { id: param(a, "id") ?? "" }, { method: "POST", body: { text: a.text } }),
  },
  {
    name: "create_task",
    description: "יוצר משימה, אופציונלית על ליד ועם אחראי ותאריך. לא שולח כלום ללקוח.",
    inputSchema: { type: "object", properties: { lead_id: { type: "string", description: "מזהה הליד (אופציונלי)" }, ...taskProps }, required: ["title"] },
    annotations: WRITE("יצירת משימה"),
    run: (a, auth) => call(taskCreate, "/api/v1/tasks", {}, auth, undefined, { method: "POST", body: pick(a, ["title", "lead_id", "assignee", "due_date", "due_time"]) }),
  },
  {
    name: "update_task",
    description: "משנה משימה: לסמן כבוצעה (done=true), לדחות (due_date), להחליף אחראי או כותרת. null מנקה תאריך/שעה/אחראי.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "מזהה המשימה" }, done: { type: "boolean" }, ...taskProps },
      required: ["id"],
    },
    annotations: WRITE("עדכון משימה", { overwrites: true, idempotent: true }),
    run: (a, auth) =>
      call(taskPatch, `/api/v1/tasks/${encodeURIComponent(param(a, "id") ?? "")}`, {}, auth, { id: param(a, "id") ?? "" }, { method: "PATCH", body: pick(a, ["title", "assignee", "due_date", "due_time", "done"]) }),
  },
  {
    name: "create_lead",
    description:
      "יוצר ליד חדש (חובה לפחות שם, טלפון או אימייל). אם כבר קיים ליד עם אותו טלפון/אימייל — מעדכן אותו במקום ליצור כפילות (created=false). " +
      "כמו ליד שנפתח ידנית: לא מפעיל את אוטומציית 'ליד חדש' ולכן לא נשלחת הודעה ללקוח. כדאי קודם לבדוק עם search_leads שהוא לא קיים.",
    inputSchema: { type: "object", properties: { ...leadProps, tags: { type: "array", items: { type: "string" } }, source: { type: "string", description: "מקור הליד (ברירת מחדל: API)" } } },
    annotations: WRITE("יצירת ליד"),
    run: (a, auth) =>
      call(leadCreate, "/api/v1/leads", {}, auth, undefined, {
        method: "POST",
        body: { ...pick(a, ["name", "phone", "email", "tags", "add_tags", "fields", "owner_email", "source"]), run_automations: false },
      }),
  },
  {
    name: "update_lead",
    description:
      "משנה פרטי ליד: שם, טלפון, אימייל, אחראי, שדות מותאמים (ממוזגים), הוספת תגיות. שימו לב: tags מחליף את כל התגיות — להוספה השתמשו ב-add_tags. אפשר לשנות רק מה שנשלח.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "מזהה הליד" }, ...leadProps, tags: { type: "array", items: { type: "string" }, description: "מחליף את כל התגיות" } }, required: ["id"] },
    annotations: WRITE("עדכון ליד", { overwrites: true, idempotent: true }),
    run: (a, auth) =>
      call(leadPatch, `/api/v1/leads/${encodeURIComponent(param(a, "id") ?? "")}`, {}, auth, { id: param(a, "id") ?? "" }, {
        method: "PATCH",
        body: pick(a, ["name", "phone", "email", "tags", "add_tags", "fields", "owner_email"]),
      }),
  },
  {
    name: "update_record",
    description:
      "משנה רשומה בטבלה (לקוח, נכס…): רק השדות שנשלחו ב-data, לפי מפתחות מ-list_tables (null מנקה שדה). כולל שדה השלב/הסטטוס של הטבלה — אם חסר משהו לפי דרישות השלב תוחזר שגיאה שמפרטת מה חסר.",
    inputSchema: {
      type: "object",
      properties: {
        table: { type: "string", description: "שם הטבלה או מזהה" },
        id: { type: "string", description: "מזהה הרשומה" },
        data: { type: "object", description: "מפתח שדה → ערך חדש, למשל {\"f_a1b2c3\": \"בתהליך\"}", additionalProperties: true },
        owner_email: { type: "string" },
      },
      required: ["table", "id", "data"],
    },
    annotations: WRITE("עדכון רשומה", { overwrites: true, idempotent: true }),
    run: (a, auth) =>
      call(
        recordPatch,
        `/api/v1/objects/${encodeURIComponent(param(a, "table") ?? "")}/records/${encodeURIComponent(param(a, "id") ?? "")}`,
        {},
        auth,
        { typeId: param(a, "table") ?? "", id: param(a, "id") ?? "" },
        { method: "PATCH", body: pick(a, ["data", "owner_email"]) }
      ),
  },
];

export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));

// What a tool returns to the model: the REST body as text (errors flagged so the model can react).
const MAX_CHARS = 60_000;
export async function toolResult(res: Response): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  let text = await res.text();
  if (text.length > MAX_CHARS) text = `${text.slice(0, MAX_CHARS)}\n…(התשובה נקטעה — צמצמו עם סינון או limit קטן יותר)`;
  return res.ok ? { content: [{ type: "text", text }] } : { content: [{ type: "text", text }], isError: true };
}
