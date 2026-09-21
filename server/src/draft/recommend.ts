/**
 * Turn the board, our roster, and the pick clock into ranked candidates.
 * Deterministic; the LLM only explains what comes out of here.
 */
import { BENCH_SLOTS, positionEligible } from "../lineup/solver.js";
import type { Board, BoardPlayer } from "./board.js";
import { type Category } from "./categories.js";
import {
  blendedValue,
  buildFit,
  buildWeights,
  candidateBuilds,
  playerValue,
  type Build,
  type BuildFit,
} from "./punt.js";

/** Candidates this close to the top score are near-ties; break them by scarcity. */
export const TIE_MARGIN = 0.3;
/** Players below this projected games count get a durability note. */
const THIN_SEASON_GAMES = 60;
/** When open starting slots nearly equal picks left, a player who fills none costs this much. */
const NO_SLOT_PENALTY = 0.75;
/** When every remaining pick is needed to fill a slot, non-fillers drop to the bottom of the board. */
const MUST_FILL_PENALTY = 5;
const SLOT_SLACK = 2;

/** Probability a player is still on the board at `pick`. Spread widens as drafts diverge from ADP. */
export function survivalAt(adp: number | null, pick: number, round: number): number {
  if (adp == null) return 0.95;
  const spread = 3 + 0.7 * round;
  return 1 / (1 + Math.exp((pick - adp) / spread));
}

/** Starting slots the current roster cannot fill, after a greedy assignment. */
export function openStartingSlots(
  rosterPositions: Array<{ position: string; count: number }>,
  roster: Array<{ positions: string[] }>,
): string[] {
  const slots: string[] = [];
  for (const { position, count } of rosterPositions) {
    if (BENCH_SLOTS.has(position)) continue;
    for (let i = 0; i < count; i += 1) slots.push(position);
  }
  const remaining = [...roster];
  const specificity = (slot: string) => remaining.filter((p) => positionEligible(p.positions, slot)).length;
  const open: string[] = [];
  for (const slot of [...slots].sort((a, b) => specificity(a) - specificity(b))) {
    const idx = remaining.findIndex((p) => positionEligible(p.positions, slot));
    if (idx >= 0) remaining.splice(idx, 1);
    else open.push(slot);
  }
  return open;
}

export type Candidate = {
  player: BoardPlayer;
  score: number;
  blended: number;
  survivalNext: number;
  likelyAvailableNext: boolean;
  fillsOpenSlot: boolean;
  /** Value under each of the leading builds, best first. */
  valueByBuild: Array<{ buildId: string; value: number }>;
  strengths: Category[];
  weaknesses: Category[];
  reasons: string[];
};

export type Recommendation = {
  round: number;
  currentPick: number;
  ourNextPick: number | null;
  builds: BuildFit[];
  weights: Array<{ buildId: string; weight: number }>;
  openSlots: string[];
  candidates: Candidate[];
};

function strengthsAndWeaknesses(player: BoardPlayer, categories: Category[]): { strengths: Category[]; weaknesses: Category[] } {
  const sorted = [...categories].sort((a, b) => player.scores[b] - player.scores[a]);
  return {
    strengths: sorted.filter((c) => player.scores[c] >= 0.5).slice(0, 3),
    weaknesses: sorted.filter((c) => player.scores[c] <= -0.5).slice(-2).reverse(),
  };
}

function describe(
  c: Omit<Candidate, "reasons">,
  top: BuildFit | undefined,
  ourNextPick: number | null,
  slots: { tight: boolean; mustFill: boolean },
): string[] {
  const reasons: string[] = [];
  if (c.strengths.length) reasons.push(`Adds ${c.strengths.join(", ")}`);
  if (top && top.build.punt.length) {
    const hurt = c.weaknesses.filter((w) => top.build.punt.includes(w));
    if (hurt.length) reasons.push(`${hurt.join(" and ")} weakness is free under ${top.build.punt.join("+")} punt`);
  } else if (c.weaknesses.length) {
    reasons.push(`Costs ${c.weaknesses.join(", ")}`);
  }
  if (ourNextPick != null) {
    const pct = Math.round(c.survivalNext * 100);
    reasons.push(c.likelyAvailableNext ? `${pct}% chance he is still here at pick ${ourNextPick}` : `Only ${pct}% chance he lasts to pick ${ourNextPick}`);
  }
  if (c.fillsOpenSlot) reasons.push("Fills an open starting slot");
  else if (slots.mustFill) reasons.push("Every pick left is needed for an open slot he cannot fill");
  else if (slots.tight) reasons.push("No open starting slot for him");
  if (c.player.gp > 0 && c.player.gp < THIN_SEASON_GAMES) reasons.push(`Projected for only ${Math.round(c.player.gp)} games`);
  if (c.player.gp <= 0) reasons.push("Out for the season; IL stash only");
  return reasons;
}

export function recommend(opts: {
  board: Board;
  taken: ReadonlySet<string>;
  ourPlayerKeys: ReadonlySet<string>;
  rosterPositions: Array<{ position: string; count: number }>;
  currentPick: number;
  round: number;
  /** Our pick numbers still to come, including the one on the clock if it is ours. */
  remainingPicks: number[];
  committedBuild: string | null;
  limit?: number;
}): Recommendation {
  const { board } = opts;
  const categories = board.categories;
  const available = board.players.filter((p) => !opts.taken.has(p.playerKey));
  const roster = board.players.filter((p) => opts.ourPlayerKeys.has(p.playerKey));

  const picksAfterThis = opts.remainingPicks.filter((p) => p > opts.currentPick);
  const ourNextPick = picksAfterThis[0] ?? null;

  const builds: Build[] = candidateBuilds(categories);
  const fits = builds
    .map((build) =>
      buildFit({
        build,
        categories,
        roster: roster.map((p) => p.scores),
        available,
        remainingPicks: opts.remainingPicks,
      }),
    )
    .sort((a, b) => b.fit - a.fit);
  const weights = buildWeights(fits, opts.round, opts.committedBuild);
  const leading = [...fits]
    .sort((a, b) => (weights.get(b.build.id) ?? 0) - (weights.get(a.build.id) ?? 0) || b.fit - a.fit)
    .slice(0, 3);

  const openSlots = openStartingSlots(opts.rosterPositions, roster);
  const mustFill = openSlots.length > 0 && opts.remainingPicks.length <= openSlots.length;
  const tight = openSlots.length > 0 && opts.remainingPicks.length - openSlots.length <= SLOT_SLACK;
  const slotPenalty = mustFill ? MUST_FILL_PENALTY : tight ? NO_SLOT_PENALTY : 0;

  const scored = available.map((player) => {
    const blended = blendedValue(player, fits, weights, categories);
    const fillsOpenSlot = openSlots.some((slot) => positionEligible(player.positions, slot));
    const survivalNext = ourNextPick == null ? 0 : survivalAt(player.adp, ourNextPick, opts.round);
    const penalty = fillsOpenSlot ? 0 : slotPenalty;
    const base: Omit<Candidate, "reasons"> = {
      player,
      blended,
      score: blended - penalty,
      survivalNext,
      likelyAvailableNext: survivalNext >= 0.6,
      fillsOpenSlot,
      valueByBuild: leading.map((f) => ({
        buildId: f.build.id,
        value: playerValue(player, new Set(f.build.punt), categories),
      })),
      ...strengthsAndWeaknesses(player, categories),
    };
    return base;
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]?.score ?? 0;
  const contenders = scored.filter((c) => top - c.score <= TIE_MARGIN);
  contenders.sort((a, b) => a.survivalNext - b.survivalNext || b.score - a.score);
  const rest = scored.slice(contenders.length);
  const ordered = [...contenders, ...rest].slice(0, opts.limit ?? 10);

  return {
    round: opts.round,
    currentPick: opts.currentPick,
    ourNextPick,
    builds: fits,
    weights: fits.map((f) => ({ buildId: f.build.id, weight: weights.get(f.build.id) ?? 0 })),
    openSlots,
    candidates: ordered.map((c) => ({ ...c, reasons: describe(c, leading[0], ourNextPick, { tight, mustFill }) })),
  };
}
