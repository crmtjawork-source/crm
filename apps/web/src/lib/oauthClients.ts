// Which apps a member may connect to their CRM account. Apps register themselves with the login server, so the name
// they show is whatever they chose; the address the answer goes back to is the part that can't be faked.
// Only Claude's own addresses, and apps on the member's own computer (Claude Code), are allowed.
const HOSTS = new Set(["claude.ai", "claude.com"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function trustedRedirect(uri: string): { ok: boolean; host: string; local: boolean } {
  try {
    const u = new URL(uri);
    const local = LOOPBACK.has(u.hostname) && (u.protocol === "http:" || u.protocol === "https:");
    return { ok: local || (u.protocol === "https:" && HOSTS.has(u.hostname)), host: u.hostname, local };
  } catch {
    return { ok: false, host: uri, local: false };
  }
}

export const CONSENT_PATH = "/oauth/consent";

// Where to go after signing in. Only the consent page may ask to be returned to, so a crafted link can't send
// someone elsewhere after they log in.
export function nextAfterLogin(search: string): string | null {
  const next = new URLSearchParams(search).get("next");
  return next && next.startsWith(`${CONSENT_PATH}?`) ? next : null;
}
