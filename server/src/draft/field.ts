/**
 * The other teams. Most rooms draft close to the host site's ADP, so the rest
 * of the draft can be forecast; a team that has shown a punt leans into it
 * within a few spots of ADP. Playing the draft out turns any plan of ours into
 * projected final rosters, and the matchup math turns those into our chance of
 * beating each team in a week.
 */
import type { Board, BoardPlayer } from "./board.js";
import type { Category } from "./categories.js";
import { matchup, teamTotals, type Matchup } from "./matchup.js";
import { slotOfPick } from "./order.js";
import { valueUnder } from "./value.js";

/** A team needs this many players before a weak category reads as a punt. */
const LEAN_MIN_PLAYERS = 3;
/** A category this many league standard deviations below the mean reads as conceded. */
const LEAN_Z = 1;
const MAX_LEANS = 2;
/** A leaning team picks the best fit among this many players at the top of ADP. */
const LEAN_WINDOW = 3;

/** Rosters by draft slot. */
export type Seats = Map<number, BoardPlayer[]>;

/** The draft as it stands, ready to be played out. */
export type Room = {
  categories: Category[];
  numTeams: number;
  rosterSize: number;
  totalPicks: number;
  fromPick: number;
  ourSlot: number;
  ourPicks: ReadonlySet<number>;
  taken: ReadonlySet<string>;
  seats: Seats;
  leans: Map<number, ReadonlySet<Category>>;
  /** Healthy players in ADP order: how the room drafts. */
  market: BoardPlayer[];
};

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
}): Room {
  const byKey = new Map(opts.board.players.map((p) => [p.playerKey, p]));
  const seats: Seats = new Map(Array.from({ length: opts.numTeams }, (_, i) => [i + 1, [] as BoardPlayer[]]));
  for (const { pick, playerKey } of opts.picks) {
    const player = byKey.get(playerKey);
    if (!player) continue;
    const slot = opts.ourPlayerKeys.has(playerKey) ? opts.ourSlot : slotOfPick(pick, opts.numTeams);
    if (slot === opts.ourSlot && !opts.ourPlayerKeys.has(playerKey)) continue;
    seats.get(slot)?.push(player);
  }
  const taken = new Set(opts.picks.map((p) => p.playerKey));
  return {
    categories: opts.board.categories,
    numTeams: opts.numTeams,
    rosterSize: opts.rosterSize,
    totalPicks: opts.numTeams * opts.rosterSize,
    fromPick: opts.fromPick,
    ourSlot: opts.ourSlot,
    ourPicks: new Set(opts.remainingPicks),
    taken,
    seats,
    leans: inferLeans(seats, opts.board.categories),
    market: opts.board.players.filter((p) => p.gp > 0 && !taken.has(p.playerKey)),
  };
}

export type PlayedOut = { seats: Seats; picks: Array<{ pick: number; playerKey: string }> };

/**
 * Play the rest of the draft. We take the first available player in `ourOrder`;
 * `first`, when given, is held for us and taken at our next pick. Everyone else
 * drafts the market, leaning toward their punt.
 */
export function playOut(room: Room, ourOrder: BoardPlayer[], first?: BoardPlayer): PlayedOut {
  const taken = new Set(room.taken);
  const seats: Seats = new Map([...room.seats].map(([slot, roster]) => [slot, [...roster]]));
  if (first) taken.add(first.playerKey);
  let held = first;
  let ourCursor = 0;
  let marketCursor = 0;

  const ourNext = (): BoardPlayer | undefined => {
    if (held) {
      const player = held;
      held = undefined;
      return player;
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
    const player = ours ? ourNext() : theirNext(slot);
    if (!player) continue;
    taken.add(player.playerKey);
    seats.get(slot)?.push(player);
    picks.push({ pick, playerKey: player.playerKey });
  }
  return { seats, picks };
}

export type Outlook = {
  rivals: Array<{ slot: number; matchup: Matchup }>;
  /** Mean chance of winning a week, across rivals. */
  winRate: number;
  /** Mean chance of winning each category, across rivals. */
  edge: Partial<Record<Category, number>>;
};

/** How our final roster stacks up against every other team's. */
export function outlook(room: Room, seats: Seats): Outlook {
  const ours = teamTotals(seats.get(room.ourSlot) ?? []);
  const rivals = [...seats]
    .filter(([slot]) => slot !== room.ourSlot)
    .map(([slot, roster]) => ({ slot, matchup: matchup(ours, teamTotals(roster), room.categories, room.rosterSize) }));
  const mean = (f: (m: Matchup) => number) => (rivals.length ? rivals.reduce((sum, r) => sum + f(r.matchup), 0) / rivals.length : 0);
  return {
    rivals,
    winRate: mean((m) => m.winProb),
    edge: Object.fromEntries(room.categories.map((cat) => [cat, mean((m) => m.categories[cat] ?? 0)])),
  };
}
