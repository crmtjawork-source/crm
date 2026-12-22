import { authenticate, ApiError } from "@/lib/server/apiAuth";
import { TOOLS, toolByName, toolResult } from "@/lib/server/mcp";

// MCP server (Streamable HTTP, stateless, JSON responses) — lets Claude (Cowork, claude.ai, Claude Code)
// work with the CRM. Read tools plus careful write tools (notes, tasks, lead / record updates), authenticated
// with a normal CRM API key (Authorization: Bearer crm_…): the key's read / write permissions decide what Claude
// can see and change.
//
//   claude mcp add --transport http crm https://<host>/api/mcp --header "Authorization: Bearer crm_…"

export const dynamic = "force-dynamic";

const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];
const NO_STORE = { "Cache-Control": "no-store" };

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const ok = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: RpcRequest["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function answer(msg: RpcRequest, auth: string): Promise<unknown | null> {
  const { id, method, params = {} } = msg;
  // A request without an id is a notification (e.g. notifications/initialized): no answer.
  if (id === undefined) return null;
  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return ok(id, {
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "crm", title: "CRM", version: "1.0.0" },
        instructions:
          "גישה ל-CRM של הארגון: לידים, הערות, משימות וטבלאות דינמיות (לקוחות, נכסים). התחילו ב-whoami כדי לראות מה מותר, " +
          "ו-list_tables כדי להכיר את הטבלאות והשדות. הנתונים בעברית; מספרי טלפון נשמרים בפורמט 05XXXXXXXX. " +
          "כלי הכתיבה משנים נתונים אמיתיים של עסק חי: לפני כתיבה ודאו עם המשתמש מה בדיוק ישונה, אל תיצרו לידים או משימות 'על ספק', " +
          "ואל תנחשו מזהים — חפשו קודם. אין כלי מחיקה, שליחת הודעות ללידים או העברת עסקה בין שלבים.",
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })) });
    case "tools/call": {
      const tool = typeof params.name === "string" ? toolByName.get(params.name) : undefined;
      if (!tool) return fail(id, -32602, `כלי לא מוכר: ${String(params.name)}`);
      const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Record<string, unknown>) : {};
      try {
        return ok(id, await toolResult(await tool.run(args, auth)));
      } catch (err) {
        console.error("mcp tool failed", tool.name, err);
        return ok(id, { content: [{ type: "text", text: "שגיאה בשרת" }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Method not found: ${String(method)}`);
  }
}

export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const auth = header.toLowerCase().startsWith("bearer ")
    ? header
    : request.headers.get("x-api-key")
      ? `Bearer ${request.headers.get("x-api-key")}`
      : "";
  try {
    // Reject a missing / revoked / expired key up front, so clients see a clear 401 instead of empty tool results.
    await authenticate(new Request(request.url, { headers: { authorization: auth } }));
  } catch (err) {
    if (err instanceof ApiError) {
      return Response.json(fail(null, -32001, err.message), {
        status: err.status,
        headers: { ...NO_STORE, "WWW-Authenticate": 'Bearer realm="crm"' },
      });
    }
    throw err;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(fail(null, -32700, "Parse error"), { status: 400, headers: NO_STORE });
  }

  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as RpcRequest[];
  if (!messages.length || messages.some((m) => !m || typeof m !== "object" || m.jsonrpc !== "2.0")) {
    return Response.json(fail(null, -32600, "Invalid Request"), { status: 400, headers: NO_STORE });
  }
  const out = (await Promise.all(messages.map((m) => answer(m, auth)))).filter((x) => x !== null);
  if (!out.length) return new Response(null, { status: 202, headers: NO_STORE });
  return Response.json(batch ? out : out[0], { headers: NO_STORE });
}

// No server-initiated stream and no sessions: tell clients to use POST only.
const NOT_ALLOWED = () => new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST", ...NO_STORE } });
export const GET = NOT_ALLOWED;
export const DELETE = NOT_ALLOWED;
