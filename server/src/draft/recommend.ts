/**
 * Turn the board, every roster, and the pick clock into ranked candidates.
 * A candidate's score is our chance of winning a week if we take him and the
 * rest of the room drafts to form. Deterministic; the LLM only explains it.
 */
import { BENCH_SLOTS, positionEligible } from "../lineup/solver.js";
import type { Board, BoardPlayer } from "./board.js";
import { type Category } from "./categories.js";
import { openRoom, outlook, playOut, type Outlook, type Room } from "./field.js";
import { slotOfPick } from "./order.js";
import { buildFit, buildWeights, candidateBuilds, playerValue, preferenceOrder, type BuildFit } from "./punt.js";

/** Candidates this close to the top score (in win rate) are near-ties; break them by scarcity. */
export const TIE_MARGIN = 0.005;
/** Players below this projected games count get a durability note. */
const THIN_SEASON_GAMES = 60;
/** When open starting slots nearly equal picks left, a player who fills none costs this much win rate. */
const NO_SLOT_PENALTY = 0.02;
/** When every remaining pick is needed to fill a slot, non-fillers drop below every filler. */
const MUST_FILL_PENALTY = 1;
const SLOT_SLACK = 2;
/** Candidates are played out under this many of the leading builds. */
const SCORED_BUILDS = 3;
/** A category whose chance against the field moves this much is called out. */
const SWING_MIN = 0.01;
/** A category we win at least this often against a rival counts as ours. */
const FAVORED = 0.6;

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
  /** Win rate after the roster-slot penalty; what the list is sorted by. */
  score: number;
  /** Our chance of winning a week against the average rival if we take him. */
  winRate: number;
  survivalNext: number;
  likelyAvailableNext: boolean;
  fillsOpenSlot: boolean;
  /** Value under each of the leading builds, best first. */
  valueByBuild: Array<{ buildId: string; value: number }>;
  strengths: Category[];
  weaknesses: Category[];
  /** Categories he moves most against the field, compared with the leading build's default pick. */
  swings: Category[];
  reasons: string[];
};

/** One other team as the leading build sees it at the end of the draft. */
export type Rival = {
  slot: number;
  /** Players drafted so far. */
  players: number;
  /** Categories this team appears to be conceding. */
  leans: Category[];
  winProb: number;
  expectedCats: number;
  /** Categories we are favored to win against them, and the ones we are expected to lose. */
  ahead: Category[];
  behind: Category[];
};

export type Field = {
  buildId: string;
  winRate: number;
  /** Our mean chance of winning each category across rivals. */
  edge: Partial<Record<Category, number>>;
  rivals: Rival[];
};

export type Recommendation = {
  round: number;
  currentPick: number;
  ourNextPick: number | null;
  builds: BuildFit[];
  weights: Array<{ buildId: string; weight: number }>;
  openSlots: string[];
  field: Field;
  candidates: Candidate[];
};

function strengthsAndWeaknesses(player: BoardPlayer, categories: Category[]): { strengths: Category[]; weaknesses: Category[] } {
  const sorted = [...categories].sort((a, b) => player.scores[b] - player.scores[a]);
  return {
    strengths: sorted.filter((c) => player.scores[c] >= 0.5).slice(0, 3),
    weaknesses: sorted.filter((c) => player.scores[c] <= -0.5).slice(-2).reverse(),
  };
}

function swingsOf(edge: Outlook["edge"], baseline: Outlook["edge"], categories: Category[]): Category[] {
  return categories
    .map((cat) => ({ cat, lift: (edge[cat] ?? 0) - (baseline[cat] ?? 0) }))
    .filter(({ lift }) => lift >= SWING_MIN)
    .sort((a, b) => b.lift - a.lift)
    .slice(0, 2)
    .map(({ cat }) => cat);
}

function fieldOf(lead: Outlook, buildId: string, room: Room): Field {
  return {
    buildId,
    winRate: lead.winRate,
    edge: lead.edge,
    rivals: lead.rivals.map(({ slot, matchup }) => ({
      slot,
      players: room.seats.get(slot)?.length ?? 0,
      leans: [...(room.leans.get(slot) ?? [])],
      winProb: matchup.winProb,
      expectedCats: matchup.expectedCats,
      ahead: room.categories.filter((c) => (matchup.categories[c] ?? 0) >= FAVORED),
      behind: room.categories.filter((c) => (matchup.categories[c] ?? 0) <= 1 - FAVORED),
    })),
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
  if (c.swings.length) reasons.push(`Swings ${c.swings.join(", ")} against the field`);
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
  /** Every pick made so far, any team. */
  picks: Array<{ pick: number; playerKey: string }>;
  ourPlayerKeys: ReadonlySet<string>;
  rosterPositions: Array<{ position: string; count: number }>;
  numTeams: number;
  rosterSize: number;
  currentPick: number;
  round: number;
  /** Our pick numbers still to come, including the one on the clock if it is ours. */
  remainingPicks: number[];
  committedBuild: string | null;
  limit?: number;
}): Recommendation {
  const { board } = opts;
  const categories = board.categories;
  const taken = new Set(opts.picks.map((p) => p.playerKey));
  const available = board.players.filter((p) => !taken.has(p.playerKey));
  const roster = board.players.filter((p) => opts.ourPlayerKeys.has(p.playerKey));

  const picksAfterThis = opts.remainingPicks.filter((p) => p > opts.currentPick);
  const ourNextPick = picksAfterThis[0] ?? null;

  const room = openRoom({
    board,
    picks: opts.picks,
    ourPlayerKeys: opts.ourPlayerKeys,
    ourSlot: slotOfPick(opts.remainingPicks[0] ?? opts.currentPick, opts.numTeams),
    remainingPicks: opts.remainingPicks,
    numTeams: opts.numTeams,
    rosterSize: opts.rosterSize,
    fromPick: opts.currentPick,
  });

  const orders = new Map(candidateBuilds(categories).map((build) => [build.id, { build, order: preferenceOrder(available, build, categories) }]));
  const fits = [...orders.values()].map(({ build, order }) => buildFit(build, room, order, available)).sort((a, b) => b.fit - a.fit);
  const weights = buildWeights(fits, opts.round, opts.committedBuild);
  const leading = [...fits]
    .sort((a, b) => (weights.get(b.build.id) ?? 0) - (weights.get(a.build.id) ?? 0) || b.fit - a.fit)
    .slice(0, SCORED_BUILDS)
    .filter((f) => (weights.get(f.build.id) ?? 0) > 0);
  const lead = leading[0]!;
  const baseline = outlook(room, playOut(room, orders.get(lead.build.id)!.order).seats);

  const openSlots = openStartingSlots(opts.rosterPositions, roster);
  const mustFill = openSlots.length > 0 && opts.remainingPicks.length <= openSlots.length;
  const tight = openSlots.length > 0 && opts.remainingPicks.length - openSlots.length <= SLOT_SLACK;
  const slotPenalty = mustFill ? MUST_FILL_PENALTY : tight ? NO_SLOT_PENALTY : 0;

  const scored = available.map((player) => {
    let winRate = 0;
    let weightSum = 0;
    let leadEdge = baseline.edge;
    for (const f of leading) {
      const w = weights.get(f.build.id)!;
      const result = outlook(room, playOut(room, orders.get(f.build.id)!.order, player).seats);
      winRate += w * result.winRate;
      weightSum += w;
      if (f === lead) leadEdge = result.edge;
    }
    winRate /= weightSum;

    const fillsOpenSlot = openSlots.some((slot) => positionEligible(player.positions, slot));
    const survivalNext = ourNextPick == null ? 0 : survivalAt(player.adp, ourNextPick, opts.round);
    const base: Omit<Candidate, "reasons"> = {
      player,
      winRate,
      score: winRate - (fillsOpenSlot ? 0 : slotPenalty),
      survivalNext,
      likelyAvailableNext: survivalNext >= 0.6,
      fillsOpenSlot,
      valueByBuild: leading.map((f) => ({
        buildId: f.build.id,
        value: playerValue(player, new Set(f.build.punt), categories),
      })),
      swings: swingsOf(leadEdge, baseline.edge, categories),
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
    field: fieldOf(baseline, lead.build.id, room),
    candidates: ordered.map((c) => ({ ...c, reasons: describe(c, lead, ourNextPick, { tight, mustFill }) })),
  };
}
