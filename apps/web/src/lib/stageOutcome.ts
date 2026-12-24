// What a pipeline stage means for the deals in it. A stage with a 100% chance
// is "closed", one with 0% (or that asks why it wasn't closed) is "not closed":
// a deal entering it is closed accordingly, and leaving it opens the deal again.
export type StageOutcome = "won" | "lost";

export function stageOutcome(stage: { winProbability: number; asksLostReason?: boolean } | undefined): StageOutcome | undefined {
  if (!stage) return undefined;
  if (stage.winProbability >= 100) return "won";
  if (stage.winProbability <= 0 || stage.asksLostReason) return "lost";
  return undefined;
}

// The columns to write together with the new stage_id.
export function outcomePatch(outcome: StageOutcome | undefined, currentStatus: string, now = new Date().toISOString()): Record<string, string | null> {
  if (outcome === "won") return { status: "won", closed_at: now, lost_reason: null };
  if (outcome === "lost") return { status: "lost", closed_at: now };
  return currentStatus === "open" ? {} : { status: "open", closed_at: null, lost_reason: null };
}
