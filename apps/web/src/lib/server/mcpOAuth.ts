import "server-only";
import { env } from "./env";

// OAuth for the MCP server. The CRM is only the protected resource; Supabase Auth (its OAuth 2.1 server) is where
// members sign in and what issues, refreshes and revokes tokens. Our part is telling clients where that server is
// (RFC 9728 metadata, below) and the consent page (/oauth/consent).

export const MCP_PATH = "/api/mcp";

// The address the client itself used: the app answers on more than one domain, and the resource must match.
function origin(request: Request): string {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "");
  return host ? `${proto}://${host}` : new URL(request.url).origin;
}

export const resourceMetadataUrl = (request: Request) => `${origin(request)}/.well-known/oauth-protected-resource${MCP_PATH}`;

export const resourceMetadata = (request: Request) => ({
  resource: `${origin(request)}${MCP_PATH}`,
  resource_name: "CRM",
  authorization_servers: [`${env.supabaseUrl().replace(/\/+$/, "")}/auth/v1`],
  bearer_methods_supported: ["header"],
  scopes_supported: ["email"],
});
