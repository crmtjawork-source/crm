import { MCP_PATH, resourceMetadata } from "@/lib/server/mcpOAuth";

// GET /.well-known/oauth-protected-resource/api/mcp (and without the path): where to sign in for the MCP server.
export async function GET(request: Request, route: RouteContext<"/.well-known/oauth-protected-resource/[[...path]]">) {
  const { path } = await route.params;
  if (path?.length && `/${path.join("/")}` !== MCP_PATH) return new Response("Not Found", { status: 404 });
  return Response.json(resourceMetadata(request), { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
}
