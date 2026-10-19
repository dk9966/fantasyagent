/**
 * Late fliers. Our last bench picks are streaming spots: a player who flops
 * is dropped for the waiver wire a few weeks in, and one who breaks out
 * stays. So a late pick is worth his upside above replacement, not his
 * projection, and a young player whose role is growing beats a veteran with
 * the same line.
 *
 * His realized production is modeled as a multiple m of his projected
 * production over an empty box line, normal with a mean set by age and the
 * projected change in minutes. Scores are linear in production, so his season
 * is `absent + m * (season - absent)`, and keeping him beats the wire when m
 * clears a threshold. Fitted on the five backtest seasons, board slots 150-330
 * (677 players): this lifts the correlation with realized value over the
 * wire from 0.39 to 0.45.
 */
import type { BoardPlayer } from "./board.js";
import { CATEGORIES, type Category } from "./categories.js";
import { normalCdf } from "./matchup.js";
import type { CategoryScores } from "./value.js";

/** Mean multiple, per unit of age and minutes feature; spread of the multiple; share of a bust's lost value the wire recovers. */
export const BREAKOUT = { base: 1.05, age: -0.099, minutes: 0.064, spread: 0.637, capture: 0.83 } as const;
/**
 * Bench picks at the end of the draft that count as streaming spots. Off:
 * at 3, a 150-run A/B backtest (seed 2) did worse, mean place 6.09 against
 * 5.51 and 15 titles against 26, and its last three picks were worth less
 * even counting a drop to the wire (-0.40 +/- 0.16).
 */
export const STREAMING_ROUNDS = 0;
const PEAK_AGE = 26;
/** A projected minutes change of this many a night is one unit of the minutes feature. */
const MINUTES_UNIT = 5;

const clamp = (x: number) => Math.max(-1.5, Math.min(1.5, x));

/** Expected multiple of his projected production. */
export function productionMultiple(player: Pick<BoardPlayer, "age" | "minutesJump">): number {
  const age = player.age == null ? 0 : clamp((player.age - PEAK_AGE) / 4);
  const minutes = player.minutesJump == null ? 0 : clamp(player.minutesJump / MINUTES_UNIT);
  return BREAKOUT.base + BREAKOUT.age * age + BREAKOUT.minutes * minutes;
}

/** How many of the last rounds are streaming spots: never more than the bench. */
export function streamingRounds(rosterSize: number, startingSlots: number, wanted = STREAMING_ROUNDS): number {
  return Math.max(0, Math.min(wanted, rosterSize - startingSlots));
}

function standardNormalPdf(z: number): number {
  return Math.exp(-(z * z) / 2) / Math.sqrt(2 * Math.PI);
}

function total(scores: CategoryScores, categories: Category[]): number {
  return categories.reduce((sum, cat) => sum + scores[cat], 0);
}

/**
 * The wire after the draft: the mean season of the next `numTeams` healthy
 * players by value once every roster spot is filled.
 */
export function replacementScores(players: BoardPlayer[], categories: Category[], totalPicks: number, numTeams: number): CategoryScores {
  const ranked = players
    .filter((p) => p.gp > 0)
    .map((p) => ({ p, v: total(p.season, categories) }))
    .sort((a, b) => b.v - a.v);
  const from = Math.min(totalPicks, Math.max(0, ranked.length - numTeams));
  const wire = ranked.slice(from, from + numTeams);
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as CategoryScores;
  for (const { p } of wire) {
    for (const cat of CATEGORIES) out[cat] += p.season[cat] / Math.max(1, wire.length);
  }
  return out;
}

export type Flier = {
  /** Expected season scores in a streaming spot: his own when kept, the wire's when dropped. */
  season: CategoryScores;
  /** Chance he outplays the wire and stays on the roster. */
  keepOdds: number;
};

/** What a player is worth in a streaming spot. */
export function flier(player: BoardPlayer, absent: CategoryScores, wire: CategoryScores, categories: Category[]): Flier {
  const delta = Object.fromEntries(CATEGORIES.map((c) => [c, player.season[c] - absent[c]])) as CategoryScores;
  const edge = total(delta, categories);
  const mean = productionMultiple(player);
  const s = BREAKOUT.spread;
  if (edge <= 1e-6) return { season: player.season, keepOdds: 0 };

  // He is dropped when m falls below the multiple at which he matches the wire.
  const threshold = (total(wire, categories) - total(absent, categories)) / edge;
  const z = (threshold - mean) / s;
  const dropOdds = normalCdf(z);
  const meanIfDropped = dropOdds > 1e-9 ? mean - (s * standardNormalPdf(z)) / dropOdds : mean;
  const season = { ...player.season };
  for (const cat of CATEGORIES) {
    const own = absent[cat] + mean * delta[cat];
    const bust = absent[cat] + meanIfDropped * delta[cat];
    season[cat] = own + BREAKOUT.capture * dropOdds * (wire[cat] - bust);
  }
  return { season, keepOdds: 1 - dropOdds };
}
