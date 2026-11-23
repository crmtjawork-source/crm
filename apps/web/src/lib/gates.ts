"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabaseClient";

// Stage gates: requirements for moving a deal between stages (see migration
// 20261120100000_stage_gates.sql). Enforced in the database; the client checks
// first so it can explain what is missing and let the agent fix it on the spot.

export type GateKind = "check" | "file";
export type GateDirection = "enter" | "leave";

export type StageGate = {
  id: string;
  stageId: string;
  direction: GateDirection;
  targetStageId?: string;
  kind: GateKind;
  label: string;
  position: number;
};

export type MissingGate = { gateId: string; label: string; kind: GateKind; direction: GateDirection; stageId: string };
// Everything the global dialog needs, for a pipeline deal ("deal") or a record ("record").
export type GateBlock = {
  scope: "deal" | "record";
  subjectId: string; // the lead's id (deal) or the record's id
  title: string; // who is being moved
  targetName: string; // where to
  missing: MissingGate[];
  recheck: () => Promise<MissingGate[]>;
  proceed: () => Promise<boolean>; // performs the move; false = still not allowed
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const mapGate = (r: Row): StageGate => ({
  id: r.id,
  stageId: r.stage_id,
  direction: r.direction,
  targetStageId: r.target_stage_id ?? undefined,
  kind: r.kind,
  label: r.label,
  position: r.position ?? 0,
});

// What is still missing to move the deal to `toStageId`. Any error (e.g. the
// migration isn't applied yet) means "nothing known to be missing".
export async function missingGates(oppId: string, toStageId: string): Promise<MissingGate[]> {
  const { data, error } = await supabase.rpc("missing_stage_gates", { p_opp: oppId, p_to: toStageId });
  if (error || !Array.isArray(data)) return [];
  return data.map((m: Row) => ({ gateId: m.gate_id, label: m.label, kind: m.kind, direction: m.direction, stageId: m.stage_id }));
}

// The error the database trigger raises when a gate is violated (race / non-UI paths).
export function parseGateError(message?: string): MissingGate[] | null {
  if (!message?.startsWith("stage_gate:")) return null;
  try {
    return (JSON.parse(message.slice("stage_gate:".length)) as Row[]).map((m) => ({ gateId: m.gate_id, label: m.label, kind: m.kind, direction: m.direction, stageId: m.stage_id }));
  } catch {
    return null;
  }
}

// A tiny event bus so any move (board, table, lead card…) can open the one global dialog.
type Listener = (b: GateBlock) => void;
const listeners = new Set<Listener>();
export const onGateBlock = (fn: Listener) => (listeners.add(fn), () => void listeners.delete(fn));
export const openGateDialog = (b: GateBlock) => listeners.forEach((fn) => fn(b));

const changed = new Set<() => void>();
const notifyChanged = () => changed.forEach((fn) => fn());

export async function setGateCheck(orgId: string, contactId: string, gateId: string, done: boolean) {
  if (done) await supabase.from("lead_gate_checks").upsert({ org_id: orgId, contact_id: contactId, gate_id: gateId }, { onConflict: "contact_id,gate_id", ignoreDuplicates: true });
  else await supabase.from("lead_gate_checks").delete().eq("contact_id", contactId).eq("gate_id", gateId);
  notifyChanged();
}

export async function uploadGateFiles(orgId: string, contactId: string, gateId: string, list: File[]): Promise<string> {
  for (const file of list) {
    if (file.size > 25 * 1024 * 1024) return `"${file.name}" גדול מ-25MB`;
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase() : "";
    const path = `${orgId}/${crypto.randomUUID()}${ext}`;
    const up = await supabase.storage.from("files").upload(path, file, { contentType: file.type || undefined });
    if (up.error) return up.error.message;
    const ins = await supabase.from("files").insert({ org_id: orgId, contact_id: contactId, name: file.name, path, size: file.size, mime: file.type || null, gate_id: gateId });
    if (ins.error) return ins.error.message;
  }
  notifyChanged();
  return "";
}

// All gates of the org (small table).
export function useStageGates() {
  const [gates, setGates] = useState<StageGate[]>([]);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("stage_gates").select("*").order("position").order("created_at");
    if (!error && data) setGates(data.map(mapGate));
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    changed.add(load);
    return () => (clearTimeout(t), void changed.delete(load));
  }, [load]);

  async function add(orgId: string, g: Omit<StageGate, "id" | "position">) {
    const position = gates.filter((x) => x.stageId === g.stageId).length;
    const { error } = await supabase.from("stage_gates").insert({ org_id: orgId, stage_id: g.stageId, direction: g.direction, target_stage_id: g.targetStageId ?? null, kind: g.kind, label: g.label, position });
    await load();
    return error?.message ?? "";
  }
  async function remove(id: string) {
    await supabase.from("stage_gates").delete().eq("id", id);
    await load();
  }
  return { gates, add, remove, reload: load };
}

// What is done for one lead: ticked check ids + file counts per gate.
export function useLeadGateState(contactId: string) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [fileNames, setFileNames] = useState<Map<string, string[]>>(new Map());
  const load = useCallback(async () => {
    const [c, f] = await Promise.all([
      supabase.from("lead_gate_checks").select("gate_id").eq("contact_id", contactId),
      supabase.from("files").select("gate_id, name").eq("contact_id", contactId).not("gate_id", "is", null),
    ]);
    setChecked(new Set((c.data ?? []).map((r: Row) => r.gate_id)));
    const m = new Map<string, string[]>();
    for (const r of (f.data ?? []) as Row[]) m.set(r.gate_id, [...(m.get(r.gate_id) ?? []), r.name]);
    setFileNames(m);
  }, [contactId]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    changed.add(load);
    return () => (clearTimeout(t), void changed.delete(load));
  }, [load]);
  return { checked, fileNames };
}

// ---- Records (custom objects whose stage is an option of the stage field) ----

export type RecordGate = { id: string; objectTypeId: string; stageValue: string; direction: GateDirection; targetValue?: string; kind: GateKind; label: string; position: number };

export async function missingRecordGates(recordId: string, toValue: string): Promise<MissingGate[]> {
  const { data, error } = await supabase.rpc("missing_record_gates", { p_record: recordId, p_to: toValue });
  if (error || !Array.isArray(data)) return [];
  return data.map((m: Row) => ({ gateId: m.gate_id, label: m.label, kind: m.kind, direction: m.direction, stageId: m.stage_id }));
}

export async function setRecordGateCheck(orgId: string, recordId: string, gateId: string, done: boolean) {
  if (done) await supabase.from("record_gate_checks").upsert({ org_id: orgId, record_id: recordId, gate_id: gateId }, { onConflict: "record_id,gate_id", ignoreDuplicates: true });
  else await supabase.from("record_gate_checks").delete().eq("record_id", recordId).eq("gate_id", gateId);
  notifyChanged();
}

export async function uploadRecordGateFiles(orgId: string, recordId: string, gateId: string, list: File[]): Promise<string> {
  for (const file of list) {
    if (file.size > 25 * 1024 * 1024) return `"${file.name}" גדול מ-25MB`;
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase() : "";
    const path = `${orgId}/${crypto.randomUUID()}${ext}`;
    const up = await supabase.storage.from("files").upload(path, file, { contentType: file.type || undefined });
    if (up.error) return up.error.message;
    const ins = await supabase.from("files").insert({ org_id: orgId, record_id: recordId, name: file.name, path, size: file.size, mime: file.type || null, record_gate_id: gateId });
    if (ins.error) return ins.error.message;
  }
  notifyChanged();
  return "";
}

export function useRecordGates(objectTypeId?: string) {
  const [gates, setGates] = useState<RecordGate[]>([]);
  const load = useCallback(async () => {
    if (!objectTypeId) return;
    const { data, error } = await supabase.from("record_stage_gates").select("*").eq("object_type_id", objectTypeId).order("position").order("created_at");
    if (!error && data)
      setGates(data.map((r: Row) => ({ id: r.id, objectTypeId: r.object_type_id, stageValue: r.stage_value, direction: r.direction, targetValue: r.target_value ?? undefined, kind: r.kind, label: r.label, position: r.position ?? 0 })));
  }, [objectTypeId]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    changed.add(load);
    return () => (clearTimeout(t), void changed.delete(load));
  }, [load]);

  async function add(orgId: string, g: Omit<RecordGate, "id" | "position" | "objectTypeId">) {
    if (!objectTypeId) return "";
    const position = gates.filter((x) => x.stageValue === g.stageValue).length;
    const { error } = await supabase.from("record_stage_gates").insert({ org_id: orgId, object_type_id: objectTypeId, stage_value: g.stageValue, direction: g.direction, target_value: g.targetValue ?? null, kind: g.kind, label: g.label, position });
    await load();
    return error?.message ?? "";
  }
  async function remove(id: string) {
    await supabase.from("record_stage_gates").delete().eq("id", id);
    await load();
  }
  return { gates, add, remove };
}

export function useRecordGateState(recordId: string) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [fileNames, setFileNames] = useState<Map<string, string[]>>(new Map());
  const load = useCallback(async () => {
    const [c, f] = await Promise.all([
      supabase.from("record_gate_checks").select("gate_id").eq("record_id", recordId),
      supabase.from("files").select("record_gate_id, name").eq("record_id", recordId).not("record_gate_id", "is", null),
    ]);
    setChecked(new Set((c.data ?? []).map((r: Row) => r.gate_id)));
    const m = new Map<string, string[]>();
    for (const r of (f.data ?? []) as Row[]) m.set(r.record_gate_id, [...(m.get(r.record_gate_id) ?? []), r.name]);
    setFileNames(m);
  }, [recordId]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    changed.add(load);
    return () => (clearTimeout(t), void changed.delete(load));
  }, [load]);
  return { checked, fileNames };
}
