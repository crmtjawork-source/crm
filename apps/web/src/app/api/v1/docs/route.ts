import { markdownDocs } from "@/lib/server/apiDocs";

// Public (no key): the API guide as Markdown. Hand this URL to a person or an AI tool.
export function GET(request: Request) {
  const base = `${new URL(request.url).origin}/api/v1`;
  return new Response(markdownDocs(base), { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
