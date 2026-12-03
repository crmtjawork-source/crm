import { openApiSpec } from "@/lib/server/apiDocs";

// Public (no key): the OpenAPI 3.1 description, for Make / Zapier / n8n / Postman / code generators.
export function GET(request: Request) {
  const base = `${new URL(request.url).origin}/api/v1`;
  return Response.json(openApiSpec(base), { headers: { "Cache-Control": "public, max-age=300" } });
}
