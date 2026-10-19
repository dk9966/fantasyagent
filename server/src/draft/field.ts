/**
 * The other teams. Most rooms draft close to the host site's ADP or its
 * preseason rank, so the rest of the draft can be forecast; a team that has
 * shown a punt leans into it within a few spots. Playing the draft out turns
 * any plan of ours into projected final rosters, and the matchup math turns
 * those into our share of each week against each team.
 */
import type { Board, BoardPlayer } from "./board.js";
import { flier, replacementScores } from "./breakout.js";
import { EMPTY_LINE, type Category } from "./categories.js";
import { matchup, teamTotals, type Matchup, type Scoring } from "./matchup.js";
import { playoffValue, qualifyProb, titleOdds, type PlayoffFormat } from "./playoff.js";
import { slotOfPick } from "./order.js";
import { categoryScores, valueUnder } from "./value.js";

/** A team needs this many players before a weak category reads as a punt. */
const LEAN_MIN_PLAYERS = 3;
/** A category this many league standard deviations below the mean reads as conceded. */
const LEAN_Z = 1;
const MAX_LEANS = 2;
/** A leaning team picks the best fit among this many players at the top of ADP. */
const LEAN_WINDOW = 3;
/** Rival picks of evidence before the room's pull toward Yahoo's rank counts as much as the ADP default. */
const TILT_PRIOR_PICKS = 24;

/** Rosters by draft slot. */
export type Seats = Map<number, BoardPlayer[]>;

/** The draft as it stands, ready to be played out. */
export type Room = {
  categories: Category[];
  scoring: Scoring;
  numTeams: number;
  rosterSize: number;
  totalPicks: number;
  fromPick: number;
  ourSlot: number;
  ourPicks: ReadonlySet<number>;
  taken: ReadonlySet<string>;
  seats: Seats;
  leans: Map<number, ReadonlySet<Category>>;
  /** How far the room drafts toward Yahoo's preseason rank and away from ADP, 0 to 1. */
  tilt: number;
  /** Set for a league whose regular season seeds a win-the-week bracket. */
  playoff: PlayoffFormat | null;
  /** Healthy players by expected pick: how the room drafts. */
  market: BoardPlayer[];
  /** Picks from this one on are streaming spots, for every team. */
  streamFrom: number;
  /** Each player as a streaming-spot pick, valued at his upside over the wire, and his chance of beating it. */
  fliers: ReadonlyMap<string, { player: BoardPlayer; keepOdds: number }>;
};

/** The player as he counts on a roster when taken at `pick`. */
export function asPicked(room: Room, player: BoardPlayer, pick: number): BoardPlayer {
  return pick >= room.streamFrom ? room.fliers.get(player.playerKey)?.player ?? player : player;
}

/** Where the room is expected to take a player: ADP pulled toward Yahoo's rank by the room's tilt. */
export function expectedPick(player: BoardPlayer, tilt: number): number {
  const { adp, yahooRank } = player;
  if (adp == null) return yahooRank ?? Number.POSITIVE_INFINITY;
  if (yahooRank == null) return adp;
  return adp + tilt * (yahooRank - adp);
}

/**
 * Least-squares fit of where rivals actually took players between ADP (0) and
 * Yahoo's rank (1). Ridge-shrunk toward ADP, which already records how Yahoo
 * rooms draft, by TILT_PRIOR_PICKS picks at the board's typical gap.
 */
export function rankTilt(rivalPicks: Array<{ pick: number; player: BoardPlayer }>, board: Board, totalPicks: number): number {
  const gap = (p: BoardPlayer) => (p.adp != null && p.yahooRank != null ? p.yahooRank - p.adp : null);
  const gaps = board.players
    .slice(0, totalPicks)
    .map(gap)
    .filter((d): d is number => d != null);
  const typical = gaps.length ? gaps.reduce((sum, d) => sum + d * d, 0) / gaps.length : 0;
  let fit = 0;
  let spread = TILT_PRIOR_PICKS * typical;
  for (const { pick, player } of rivalPicks) {
    const d = gap(player);
    if (d == null) continue;
    fit += d * (pick - player.adp!);
    spread += d * d;
  }
  return spread > 0 ? Math.min(1, Math.max(0, fit / spread)) : 0;
}

/** Categories each team appears to be conceding, judged against the rest of the league. */
export function inferLeans(seats: Seats, categories: Category[]): Map<number, ReadonlySet<Category>> {
  const totals = new Map([...seats].map(([slot, roster]) => [slot, teamTotals(roster)]));
  const spread = new Map(
    categories.map((cat) => {
      const values = [...totals.values()].map((t) => t[cat]);
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const std = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
      return [cat, { mean, std }];
    }),
  );

  const leans = new Map<number, ReadonlySet<Category>>();
  for (const [slot, roster] of seats) {
    if (roster.length < LEAN_MIN_PLAYERS) {
      leans.set(slot, new Set());
      continue;
    }
    const z = categories
      .map((cat) => {
        const { mean, std } = spread.get(cat)!;
        return { cat, z: std > 0 ? (totals.get(slot)![cat] - mean) / std : 0 };
      })
      .filter((c) => c.z <= -LEAN_Z)
      .sort((a, b) => a.z - b.z)
      .slice(0, MAX_LEANS);
    leans.set(slot, new Set(z.map((c) => c.cat)));
  }
  return leans;
}

export function openRoom(opts: {
  board: Board;
  picks: Array<{ pick: number; playerKey: string }>;
  ourPlayerKeys: ReadonlySet<string>;
  ourSlot: number;
  /** Our pick numbers still to come. */
  remainingPicks: number[];
  numTeams: number;
  rosterSize: number;
  fromPick: number;
  scoring: Scoring;
  playoff?: PlayoffFormat | null;
  /** How many of the last rounds are streaming spots. */
  streamingRounds?: number;
}): Room {
  const totalPicks = opts.numTeams * opts.rosterSize;
  const streaming = opts.streamingRounds ?? 0;
  const streamFrom = streaming > 0 ? (opts.rosterSize - streaming) * opts.numTeams + 1 : Number.POSITIVE_INFINITY;
  const fliers = new Map<string, { player: BoardPlayer; keepOdds: number }>();
  if (streaming > 0) {
    const { categories, pool } = opts.board;
    const absent = categoryScores(EMPTY_LINE, pool);
    const wire = replacementScores(opts.board.players, categories, totalPicks, opts.numTeams);
    for (const p of opts.board.players) {
      if (p.gp <= 0) continue;
      const { season, keepOdds } = flier(p, absent, wire, categories);
      fliers.set(p.playerKey, { player: { ...p, season }, keepOdds });
    }
  }
  const placed = (player: BoardPlayer, pick: number) => (pick >= streamFrom ? fliers.get(player.playerKey)?.player ?? player : player);
  const byKey = new Map(opts.board.players.map((p) => [p.playerKey, p]));
  const seats: Seats = new Map(Array.from({ length: opts.numTeams }, (_, i) => [i + 1, [] as BoardPlayer[]]));
  const rivalPicks: Array<{ pick: number; player: BoardPlayer }> = [];
  for (const { pick, playerKey } of opts.picks) {
    const player = byKey.get(playerKey);
    if (!player) continue;
    const ours = opts.ourPlayerKeys.has(playerKey);
    const slot = ours ? opts.ourSlot : slotOfPick(pick, opts.numTeams);
    if (slot === opts.ourSlot && !ours) continue;
    seats.get(slot)?.push(placed(player, pick));
    if (!ours) rivalPicks.push({ pick, player });
  }
  const taken = new Set(opts.picks.map((p) => p.playerKey));
  const tilt = rankTilt(rivalPicks, opts.board, totalPicks);
  return {
    categories: opts.board.categories,
    scoring: opts.scoring,
    playoff: opts.playoff ?? null,
    numTeams: opts.numTeams,
    rosterSize: opts.rosterSize,
    totalPicks,
    fromPick: opts.fromPick,
    ourSlot: opts.ourSlot,
    ourPicks: new Set(opts.remainingPicks),
    taken,
    seats,
    leans: inferLeans(seats, opts.board.categories),
    tilt,
    market: opts.board.players
      .filter((p) => p.gp > 0 && !taken.has(p.playerKey))
      .map((p) => ({ p, at: expectedPick(p, tilt) }))
      .sort((a, b) => a.at - b.at)
      .map(({ p }) => p),
    streamFrom,
    fliers,
  };
}

export type PlayedOut = { seats: Seats; picks: Array<{ pick: number; playerKey: string }> };

/**
 * Play the rest of the draft. We take the first available player in `ourOrder`;
 * `first`, when given, is held for us and taken at our next pick. Everyone else
 * drafts the market, leaning toward their punt.
 */
export function playOut(
  room: Room,
  ourOrder: BoardPlayer[],
  first?: BoardPlayer,
  /** When set, our picks after `first` are the best score against the roster so far, not the static order. */
  scoreOur?: (player: BoardPlayer, roster: BoardPlayer[]) => number,
): PlayedOut {
  const taken = new Set(room.taken);
  const seats: Seats = new Map([...room.seats].map(([slot, roster]) => [slot, [...roster]]));
  if (first) taken.add(first.playerKey);
  let held = first;
  let ourCursor = 0;
  let marketCursor = 0;

  const ourNext = (pick: number): BoardPlayer | undefined => {
    if (held) {
      const player = held;
      held = undefined;
      return player;
    }
    if (scoreOur) {
      const roster = seats.get(room.ourSlot) ?? [];
      let best: BoardPlayer | undefined;
      let bestScore = Number.NEGATIVE_INFINITY;
      for (const player of room.market) {
        if (taken.has(player.playerKey)) continue;
        const score = scoreOur(asPicked(room, player, pick), roster);
        if (score > bestScore) {
          best = player;
          bestScore = score;
        }
      }
      return best;
    }
    while (ourCursor < ourOrder.length && taken.has(ourOrder[ourCursor]!.playerKey)) ourCursor += 1;
    return ourOrder[ourCursor];
  };

  const theirNext = (slot: number): BoardPlayer | undefined => {
    while (marketCursor < room.market.length && taken.has(room.market[marketCursor]!.playerKey)) marketCursor += 1;
    const lean = room.leans.get(slot);
    if (!lean?.size) return room.market[marketCursor];
    let best: BoardPlayer | undefined;
    let bestValue = Number.NEGATIVE_INFINITY;
    for (let i = marketCursor, seen = 0; i < room.market.length && seen < LEAN_WINDOW; i += 1) {
      const player = room.market[i]!;
      if (taken.has(player.playerKey)) continue;
      seen += 1;
      const value = valueUnder(player.scores, lean, room.categories);
      if (value > bestValue) {
        best = player;
        bestValue = value;
      }
    }
    return best;
  };

  const picks: PlayedOut["picks"] = [];
  for (let pick = room.fromPick; pick <= room.totalPicks; pick += 1) {
    const ours = room.ourPicks.has(pick);
    const slot = ours ? room.ourSlot : slotOfPick(pick, room.numTeams);
    const player = ours ? ourNext(pick) : theirNext(slot);
    if (!player) continue;
    taken.add(player.playerKey);
    seats.get(slot)?.push(asPicked(room, player, pick));
    picks.push({ pick, playerKey: player.playerKey });
  }
  return { seats, picks };
}

export type Outlook = {
  rivals: Array<{ slot: number; matchup: Matchup }>;
  /** Expected winning percentage across rivals, under the league's scoring. */
  winRate: number;
  /** Mean chance of winning each category, across rivals. */
  edge: Partial<Record<Category, number>>;
  /** What the draft maximizes: the scoring win rate, or title odds when the league has a bracket. */
  objective: number;
  /** Chance of finishing in the playoff spots, and of winning a playoff week against the other teams in. */
  playoff: { qualify: number; weekWin: number; titleOdds: number; value: number } | null;
};

/** How our final roster stacks up against every other team's. */
export function outlook(room: Room, seats: Seats): Outlook {
  const ours = teamTotals(seats.get(room.ourSlot) ?? []);
  const rivals = [...seats]
    .filter(([slot]) => slot !== room.ourSlot)
    .map(([slot, roster]) => ({ slot, matchup: matchup(ours, teamTotals(roster), room) }));
  const mean = (f: (m: Matchup) => number) => (rivals.length ? rivals.reduce((sum, r) => sum + f(r.matchup), 0) / rivals.length : 0);
  const winRate = mean((m) => m.winPct);
  const categories = room.categories.length;
  const catRate = categories ? mean((m) => m.expectedCats / categories) : 0;
  let playoff: Outlook["playoff"] = null;
  if (room.playoff && categories) {
    const fieldSize = Math.min(Math.max(0, room.playoff.teams - 1), rivals.length);
    const toughest = [...rivals].sort((a, b) => a.matchup.expectedCats - b.matchup.expectedCats).slice(0, fieldSize);
    const weekWin = fieldSize ? toughest.reduce((sum, r) => sum + r.matchup.winProb, 0) / fieldSize : mean((m) => m.winProb);
    const qualify = qualifyProb(catRate, room.playoff, { numTeams: room.numTeams, categories });
    const rounds = room.playoff.rounds;
    playoff = { qualify, weekWin, titleOdds: titleOdds(qualify, weekWin, rounds), value: playoffValue(qualify, weekWin, rounds) };
  }
  return {
    rivals,
    winRate,
    edge: Object.fromEntries(room.categories.map((cat) => [cat, mean((m) => m.categories[cat] ?? 0)])),
    objective: playoff?.value ?? winRate,
    playoff,
  };
}
