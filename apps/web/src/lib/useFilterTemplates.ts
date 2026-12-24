"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import type { LeadFilter } from "./leadFilters";

export type FilterTemplate = { id: string; name: string; filter: LeadFilter; shared: boolean; createdBy?: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const map = (r: Record<string, any>): FilterTemplate => ({ id: r.id, name: r.name, filter: r.filter, shared: r.shared, createdBy: r.created_by ?? undefined });
const fetchTemplates = async (orgId: string, scope: string) =>
  ((await supabase.from("filter_templates").select("*").eq("org_id", orgId).eq("scope", scope).order("name")).data ?? []).map(map);

// The saved filters of one kind of list: the team's, plus this member's own.
export function useFilterTemplates(orgId: string, scope: string) {
  const [templates, setTemplates] = useState<FilterTemplate[]>([]);

  useEffect(() => {
    if (!orgId) return;
    let live = true;
    fetchTemplates(orgId, scope).then((t) => live && setTemplates(t));
    return () => {
      live = false;
    };
  }, [orgId, scope]);

  const save = useCallback(
    async (t: { id?: string; name: string; filter: LeadFilter; shared: boolean }) => {
      const row = { name: t.name, filter: t.filter, shared: t.shared };
      const q = t.id ? supabase.from("filter_templates").update({ ...row, updated_at: new Date().toISOString() }).eq("id", t.id) : supabase.from("filter_templates").insert({ ...row, org_id: orgId, scope });
      const { data, error } = await q.select().single();
      if (error || !data) throw new Error("שמירת התבנית נכשלה. אפשר לנסות שוב.");
      const saved = map(data);
      setTemplates((ts) => [...ts.filter((x) => x.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      return saved;
    },
    [orgId, scope]
  );

  const remove = useCallback(async (id: string) => {
    const { data, error } = await supabase.from("filter_templates").delete().eq("id", id).select("id");
    if (error || !data?.length) throw new Error("מחיקת התבנית נכשלה.");
    setTemplates((ts) => ts.filter((x) => x.id !== id));
  }, []);

  return { templates, save, remove };
}
