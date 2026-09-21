import { desc, gt } from "drizzle-orm";
import { db } from "../db/index.js";
import { playerIntel } from "../db/schema.js";
import type { Adjustment } from "../projections/blend.js";

/** Facts older than this stop moving the numbers (they stay in history). */
export const INTEL_WINDOW_DAYS = 30;
const MIN_CONFIDENCE = 0.5;

export type IntelFact = {
  playerKey: string;
  kind: string;
  direction: string;
  adjustment: Adjustment;
  confidence: number;
  publishedAt: Date;
};

/**
 * Fold facts into one bounded adjustment per player. Injury facts supersede
 * each other (latest wins, so "cleared to play" cancels "out six weeks").
 * Role and minutes facts accumulate, weighted by confidence.
 */
export function foldAdjustments(facts: IntelFact[]): Map<string, Adjustment> {
  const out = new Map<string, Adjustment>();
  const latestInjury = new Set<string>();
  const sorted = [...facts].sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  for (const fact of sorted) {
    if (fact.confidence < MIN_CONFIDENCE) continue;
    const current = out.get(fact.playerKey) ?? {};
    if (fact.kind === "injury") {
      if (latestInjury.has(fact.playerKey)) continue;
      latestInjury.add(fact.playerKey);
      if (fact.adjustment.outForSeason) current.outForSeason = true;
      if (fact.adjustment.gamesOut) current.gamesOut = fact.adjustment.gamesOut;
    } else if (fact.adjustment.minutesShift) {
      current.minutesShift = (current.minutesShift ?? 0) + fact.adjustment.minutesShift * fact.confidence;
    }
    out.set(fact.playerKey, current);
  }
  return out;
}

export async function loadAdjustments(now = new Date()): Promise<Map<string, Adjustment>> {
  const since = new Date(now.getTime() - INTEL_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({
      playerKey: playerIntel.playerKey,
      kind: playerIntel.kind,
      direction: playerIntel.direction,
      adjustment: playerIntel.adjustment,
      confidence: playerIntel.confidence,
      publishedAt: playerIntel.publishedAt,
    })
    .from(playerIntel)
    .where(gt(playerIntel.publishedAt, since))
    .orderBy(desc(playerIntel.publishedAt));
  return foldAdjustments(rows.map((r) => ({ ...r, adjustment: r.adjustment as Adjustment })));
}
