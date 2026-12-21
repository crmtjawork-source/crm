import "server-only";
import { GET as leadsList } from "@/app/api/v1/leads/route";
import { GET as leadGet } from "@/app/api/v1/leads/[id]/route";
import { GET as leadNotes } from "@/app/api/v1/leads/[id]/notes/route";
import { GET as objectTypes } from "@/app/api/v1/objects/route";
import { GET as recordsList } from "@/app/api/v1/objects/[typeId]/records/route";
import { GET as recordGet } from "@/app/api/v1/objects/[typeId]/records/[id]/route";
import { GET as whoAmI } from "@/app/api/v1/me/route";

// MCP (Model Context Protocol) tools for the CRM — stage 1: read only.
//
// Every tool calls the matching /api/v1 route handler in-process with the caller's own API key, so there is a
// single source of truth: the same key permissions (leads / per-table read), rate limit, serialization and
// error messages as the public REST API. Nothing here reads the database directly.

type Args = Record<string, unknown>;
type Handler = (request: Request, ctx: never) => Promise<Response> | Response;

export type McpTool = {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  annotations: { title: string; readOnlyHint: true; openWorldHint: false };
  run: (args: Args, auth: string) => Promise<Response>;
};

const ORIGIN = "https://mcp.internal";

function param(args: Args, key: string): string | undefined {
  const v = args[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function call(handler: Handler, path: string, query: Record<string, string | undefined>, auth: string, params?: Record<string, string>) {
  const url = new URL(path, ORIGIN);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
  const request = new Request(url, { method: "GET", headers: { authorization: auth } });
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

const READ = (title: string) => ({ title, readOnlyHint: true as const, openWorldHint: false as const });

export const TOOLS: McpTool[] = [
  {
    name: "whoami",
    description: "מי המפתח הזה ומה מותר לו: שם הארגון, הרשאת לידים והרשאות לכל טבלה. כדאי לקרוא ראשון.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ("הרשאות המפתח"),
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
    description: "הטבלאות הדינמיות ב-CRM (לקוחות, נכסים וכו') עם השדות שלהן, סוגי השדות ואפשרויות הבחירה. מחזיר רק טבלאות שלמפתח יש הרשאה אליהן.",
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
];

export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));

// What a tool returns to the model: the REST body as text (errors flagged so the model can react).
const MAX_CHARS = 60_000;
export async function toolResult(res: Response): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  let text = await res.text();
  if (text.length > MAX_CHARS) text = `${text.slice(0, MAX_CHARS)}\n…(התשובה נקטעה — צמצמו עם סינון או limit קטן יותר)`;
  return res.ok ? { content: [{ type: "text", text }] } : { content: [{ type: "text", text }], isError: true };
}
