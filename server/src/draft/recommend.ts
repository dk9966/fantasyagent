/**
 * Turn the board, every roster, and the pick clock into ranked candidates.
 * A candidate's score is what the draft maximizes if we take him and the rest
 * of the room drafts to form: the scoring win rate, or title odds in a playoff
 * league. Deterministic; the LLM only explains it.
 */
import { BENCH_SLOTS, positionEligible } from "../lineup/solver.js";
import type { Board, BoardPlayer } from "./board.js";
import { streamingRounds } from "./breakout.js";
import { type Category } from "./categories.js";
import { asPicked, expectedPick, openRoom, outlook, playOut, type Outlook, type Room } from "./field.js";
import { leverage, type Scoring } from "./matchup.js";
import type { PlayoffFormat } from "./playoff.js";
import { slotOfPick } from "./order.js";
import { buildFit, buildWeights, candidateBuilds, playerValue, preferenceOrder, rosterScore, type BuildFit } from "./punt.js";

/**
 * Margins below are in category-share units and scale with the league's leverage.
 * Candidates this close to the top score are near-ties; break them by scarcity.
 */
export const TIE_MARGIN = 0.002;
/** Players below this projected games count get a durability note. */
const THIN_SEASON_GAMES = 60;
/** When open starting slots nearly equal picks left, a player who fills none costs this much. */
const NO_SLOT_PENALTY = 0.008;
/** When every remaining pick is needed to fill a slot, non-fillers drop below every filler. */
const MUST_FILL_PENALTY = 1;
const SLOT_SLACK = 2;
/** Candidates are played out under this many of the leading builds. */
const SCORED_BUILDS = 3;
/** A category whose chance against the field moves this much is called out. */
const SWING_MIN = 0.01;
/** A category we win at least this often against a rival counts as ours. */
const FAVORED = 0.6;

/** Probability a player is still on the board at `pick`, given where the room is expected to take him. */
export function survivalAt(expected: number, pick: number, round: number): number {
  if (!Number.isFinite(expected)) return 0.95;
  const spread = 3 + 0.7 * round;
  return 1 / (1 + Math.exp((pick - expected) / spread));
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

/** Starting slots in the lineup: every slot but bench and injury slots. */
function startingSlotCount(rosterPositions: Array<{ position: string; count: number }>): number {
  return rosterPositions.reduce((sum, { position, count }) => sum + (BENCH_SLOTS.has(position) ? 0 : count), 0);
}

export type Candidate = {
  player: BoardPlayer;
  /** Win rate after the roster-slot penalty; what the list is sorted by. */
  score: number;
  /** Our expected winning percentage against the average rival if we take him. */
  winRate: number;
  /** Chance of winning the title if we take him. Null when the league has no bracket. */
  titleOdds: number | null;
  survivalNext: number;
  likelyAvailableNext: boolean;
  /** In a streaming spot, the chance he outplays the waiver wire and stays. Null in earlier rounds. */
  keepOdds: number | null;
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
  /** Expected share of the week's record against them, under regular-season scoring. */
  winPct: number;
  expectedCats: number;
  /** Categories we are favored to win against them, and the ones we are expected to lose. */
  ahead: Category[];
  behind: Category[];
};

export type Field = {
  buildId: string;
  scoring: Scoring;
  /** How far the room drafts toward Yahoo's preseason rank rather than ADP, 0 to 1. */
  tilt: number;
  winRate: number;
  /** Our mean chance of winning each category across rivals. */
  edge: Partial<Record<Category, number>>;
  /** Set when the league seeds a bracket: the chance of making it, of winning a playoff week, and of winning the title. */
  playoff: { qualify: number; weekWin: number; titleOdds: number } | null;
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
    scoring: room.scoring,
    tilt: room.tilt,
    winRate: lead.winRate,
    edge: lead.edge,
    playoff: lead.playoff
      ? { qualify: lead.playoff.qualify, weekWin: lead.playoff.weekWin, titleOdds: lead.playoff.titleOdds }
      : null,
    rivals: lead.rivals.map(({ slot, matchup }) => ({
      slot,
      players: room.seats.get(slot)?.length ?? 0,
      leans: [...(room.leans.get(slot) ?? [])],
      winPct: matchup.winPct,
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
  slots: { tight: boolean; mustFill: boolean; late: boolean },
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
  if (slots.late && c.player.playoffGames != null) reasons.push(`His team plays ${c.player.playoffGames} games in the playoff weeks`);
  if (c.keepOdds != null) {
    const why = [
      c.player.age != null ? `age ${Math.round(c.player.age)}` : null,
      c.player.minutesJump != null && Math.abs(c.player.minutesJump) >= 2
        ? `minutes ${c.player.minutesJump > 0 ? "up" : "down"} ${Math.abs(Math.round(c.player.minutesJump))}`
        : null,
    ].filter(Boolean);
    reasons.push(`Late flier: ${Math.round(c.keepOdds * 100)}% chance he beats the waiver wire${why.length ? ` (${why.join(", ")})` : ""}`);
  }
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
  scoring: Scoring;
  /** When set, builds and players are ranked by the chance of winning the title. */
  playoff?: PlayoffFormat | null;
  currentPick: number;
  round: number;
  /** Our pick numbers still to come, including the one on the clock if it is ours. */
  remainingPicks: number[];
  /** Last rounds valued as streaming spots; defaults to STREAMING_ROUNDS. */
  streamingRounds?: number;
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
    scoring: opts.scoring,
    playoff: opts.playoff,
    streamingRounds: streamingRounds(opts.rosterSize, startingSlotCount(opts.rosterPositions), opts.streamingRounds),
  });
  const streaming = opts.currentPick >= room.streamFrom;

  const orders = new Map(candidateBuilds(categories).map((build) => [build.id, { build, order: preferenceOrder(available, build, categories) }]));
  const fits = [...orders.values()].map(({ build, order }) => buildFit(build, room, order, available)).sort((a, b) => b.fit - a.fit);
  const scale = leverage(opts.scoring, categories.length);
  const weights = buildWeights(fits, opts.round, scale);
  const leading = [...fits]
    .sort((a, b) => (weights.get(b.build.id) ?? 0) - (weights.get(a.build.id) ?? 0) || b.fit - a.fit)
    .slice(0, SCORED_BUILDS)
    .filter((f) => (weights.get(f.build.id) ?? 0) > 0);
  const lead = leading[0]!;
  const scoreFor = (build: BuildFit["build"]) => {
    const punt = new Set(build.punt);
    return (player: BoardPlayer, roster: BoardPlayer[]) => rosterScore(player, roster, punt, categories, opts.rosterSize);
  };
  const baseline = outlook(room, playOut(room, orders.get(lead.build.id)!.order, undefined, scoreFor(lead.build)).seats);

  const openSlots = openStartingSlots(opts.rosterPositions, roster);
  const mustFill = openSlots.length > 0 && opts.remainingPicks.length <= openSlots.length;
  const tight = openSlots.length > 0 && opts.remainingPicks.length - openSlots.length <= SLOT_SLACK;
  const slotPenalty = mustFill ? MUST_FILL_PENALTY : tight ? NO_SLOT_PENALTY * scale : 0;

  const scored = available.map((player) => {
    let winRate = 0;
    let objective = 0;
    let title = 0;
    let weightSum = 0;
    let leadEdge = baseline.edge;
    for (const f of leading) {
      const w = weights.get(f.build.id)!;
      const result = outlook(room, playOut(room, orders.get(f.build.id)!.order, player, scoreFor(f.build)).seats);
      winRate += w * result.winRate;
      objective += w * result.objective;
      title += w * (result.playoff?.titleOdds ?? result.winRate);
      weightSum += w;
      if (f === lead) leadEdge = result.edge;
    }
    winRate /= weightSum;
    objective /= weightSum;
    title /= weightSum;

    const picked = asPicked(room, player, opts.currentPick);
    const fillsOpenSlot = openSlots.some((slot) => positionEligible(player.positions, slot));
    const survivalNext = ourNextPick == null ? 0 : survivalAt(expectedPick(player, room.tilt), ourNextPick, opts.round);
    const base: Omit<Candidate, "reasons"> = {
      player,
      winRate,
      titleOdds: opts.playoff ? title : null,
      score: objective - (fillsOpenSlot ? 0 : slotPenalty),
      survivalNext,
      likelyAvailableNext: survivalNext >= 0.6,
      keepOdds: streaming ? room.fliers.get(player.playerKey)?.keepOdds ?? null : null,
      fillsOpenSlot,
      valueByBuild: leading.map((f) => ({
        buildId: f.build.id,
        value: playerValue(picked, new Set(f.build.punt), categories),
      })),
      swings: swingsOf(leadEdge, baseline.edge, categories),
      ...strengthsAndWeaknesses(player, categories),
    };
    return base;
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]?.score ?? 0;
  const contenders = scored.filter((c) => top - c.score <= TIE_MARGIN * scale);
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
    candidates: ordered.map((c) => ({
      ...c,
      reasons: describe(c, lead, ourNextPick, { tight, mustFill, late: opts.round > opts.rosterSize - 3 }),
    })),
  };
}
