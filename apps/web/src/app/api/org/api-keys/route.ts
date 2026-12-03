import { errorResponse, HttpError, requireOrgRole, requireOwnOrg, requireUser } from "@/lib/server/auth";
import { supabaseAdmin } from "@/lib/server/supabaseAdmin";
import { generateKey, normalizePermissions } from "@/lib/server/apiAuth";

// Admin-only: manage the keys other tools use to call /api/v1. The full key is returned once, on creation.

export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    const orgId = await requireOwnOrg(user);
    await requireOrgRole(user, orgId, ["owner", "admin"]);
    const db = supabaseAdmin();
    const [{ data: keys }, { data: audit }] = await Promise.all([
      db.from("api_keys").select("id, name, key_prefix, permissions, created_at, last_used_at, expires_at, revoked_at").eq("org_id", orgId).order("created_at", { ascending: false }),
      db.from("api_audit").select("id, key_id, method, path, status, detail, at").eq("org_id", orgId).order("at", { ascending: false }).limit(40),
    ]);
    return Response.json({ keys: keys ?? [], audit: audit ?? [] });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const orgId = await requireOwnOrg(user);
    await requireOrgRole(user, orgId, ["owner", "admin"]);
    const b = (await request.json()) as { action?: string; id?: string; name?: string; permissions?: unknown; expiresInDays?: number | null };
    const db = supabaseAdmin();

    if (b.action === "revoke") {
      if (!b.id) throw new HttpError(400, "חסר מזהה מפתח");
      const { error } = await db.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", b.id).eq("org_id", orgId).is("revoked_at", null);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (b.action === "update") {
      if (!b.id) throw new HttpError(400, "חסר מזהה מפתח");
      const patch: Record<string, unknown> = {};
      if (typeof b.name === "string" && b.name.trim()) patch.name = b.name.trim().slice(0, 80);
      if (b.permissions !== undefined) patch.permissions = normalizePermissions(b.permissions);
      if (!Object.keys(patch).length) throw new HttpError(400, "אין מה לעדכן");
      const { error } = await db.from("api_keys").update(patch).eq("id", b.id).eq("org_id", orgId).is("revoked_at", null);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    // create
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 80) : "";
    if (!name) throw new HttpError(400, "צריך לתת למפתח שם (למשל: שם הכלי שמתחבר)");
    const permissions = normalizePermissions(b.permissions);
    const days = typeof b.expiresInDays === "number" && b.expiresInDays > 0 ? Math.min(b.expiresInDays, 3650) : null;
    const { key, prefix, hash } = generateKey();
    const { data, error } = await db
      .from("api_keys")
      .insert({
        org_id: orgId,
        name,
        key_prefix: prefix,
        key_hash: hash,
        permissions,
        created_by: user.userId,
        expires_at: days ? new Date(Date.now() + days * 86400000).toISOString() : null,
      })
      .select("id")
      .single();
    if (error || !data) throw error ?? new Error("יצירת המפתח נכשלה");
    return Response.json({ id: data.id, key });
  } catch (err) {
    return errorResponse(err);
  }
}
