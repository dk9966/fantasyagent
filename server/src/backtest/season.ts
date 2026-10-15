/**
 * Play a drafted league through real box scores. Each day every team starts
 * the best legal lineup among players who actually played, judged only on
 * preseason value; each week is nine categories head to head.
 */
import { EMPTY_LINE, rate, type Category, type StatLine } from "../draft/categories.js";
import { BENCH_SLOTS, solveLineup, type LineupPlayer } from "../lineup/solver.js";
import { ROSTER_POSITIONS } from "./league.js";
import { shuffle, type Rng } from "./rng.js";
import type { Actuals } from "./types.js";

/** Scoring periods per fantasy week. */
export type Week = number[];

const DAY_MS = 86_400_000;

/** Week 1 runs from opening night through the first Sunday; every week after is Monday to Sunday. */
export function fantasyWeeks(days: Actuals["days"], count: number): Week[] {
  if (!days.length) throw new Error("No game days");
  const ms = (date: string) => Date.parse(`${date}T00:00:00Z`);
  const first = ms(days[0]!.date);
  const firstSunday = first + ((7 - new Date(first).getUTCDay()) % 7) * DAY_MS;
  const weeks: Week[] = [];
  for (const { period, date } of days) {
    const at = ms(date);
    const index = at <= firstSunday ? 0 : 1 + Math.floor((at - firstSunday - DAY_MS) / (7 * DAY_MS));
    (weeks[index] ??= []).push(period);
  }
  const full = weeks.filter(Boolean);
  if (full.length < count) throw new Error(`Season has ${full.length} weeks, need ${count}`);
  return full.slice(0, count);
}

/** Circle-method round robin: `n - 1` rounds of `n / 2` pairings over team indices. */
export function roundRobin(n: number): Array<Array<[number, number]>> {
  const teams = Array.from({ length: n }, (_, i) => i);
  const rounds: Array<Array<[number, number]>> = [];
  for (let r = 0; r < n - 1; r += 1) {
    const round: Array<[number, number]> = [];
    for (let i = 0; i < n / 2; i += 1) round.push([teams[i]!, teams[n - 1 - i]!]);
    rounds.push(round);
    teams.splice(1, 0, teams.pop()!);
  }
  return rounds;
}

export type SimPlayer = { playerKey: string; positions: string[]; value: number };

/** Starters for one day. A player without a box score had no game or sat, which a manager knows before lock. */
export function startersOn(period: number, roster: SimPlayer[], games: Actuals["games"]): string[] {
  const players: LineupPlayer[] = roster.map((p) => ({
    playerKey: p.playerKey,
    name: p.playerKey,
    editorialTeamAbbr: "",
    eligiblePositions: p.positions,
    selectedPosition: "BN",
    status: null,
    statusFull: null,
    isEditable: true,
    isStarting: null,
    isUndroppable: false,
    percentOwned: null,
    hasRecentNotes: false,
    hasGame: games[p.playerKey]?.[period] != null,
    recentPoints: p.value,
  }));
  return solveLineup({ date: String(period), rosterPositions: ROSTER_POSITIONS, players })
    .assignments.filter((a) => !BENCH_SLOTS.has(a.position))
    .map((a) => a.playerKey);
}

function add(into: StatLine, line: StatLine): void {
  for (const key of Object.keys(into) as Array<keyof StatLine>) into[key] += line[key];
}

export function weekTotals(week: Week, roster: SimPlayer[], games: Actuals["games"]): StatLine {
  const total: StatLine = { ...EMPTY_LINE };
  for (const period of week) {
    for (const key of startersOn(period, roster, games)) add(total, games[key]![period]!);
  }
  return total;
}

function categoryValue(line: StatLine, cat: Category): number {
  if (cat === "FG%") return rate(line.FGM, line.FGA);
  if (cat === "FT%") return rate(line.FTM, line.FTA);
  return line[cat];
}

export type Outcome = "W" | "L" | "T";

/** Each category from team A's side. Fewer turnovers wins; percentages come from the week's makes and attempts. */
export function scoreMatchup(a: StatLine, b: StatLine, categories: readonly Category[]): Record<Category, Outcome> {
  const out = {} as Record<Category, Outcome>;
  for (const cat of categories) {
    const diff = categoryValue(a, cat) - categoryValue(b, cat);
    const signed = cat === "TO" ? -diff : diff;
    out[cat] = signed > 0 ? "W" : signed < 0 ? "L" : "T";
  }
  return out;
}

export type Record3 = { w: number; l: number; t: number };

export type TeamResult = {
  slot: number;
  record: Record3;
  byCategory: Record<Category, Record3>;
  /** Category win percentage, ties counting half. */
  pct: number;
  place: number;
};

const flip: Record<Outcome, Outcome> = { W: "L", L: "W", T: "T" };
const bump = (r: Record3, o: Outcome) => (o === "W" ? (r.w += 1) : o === "L" ? (r.l += 1) : (r.t += 1));

/** Rank by category win percentage, then category wins, then a seeded coin flip. */
export function standings(records: Array<Omit<TeamResult, "pct" | "place">>, rng: Rng): TeamResult[] {
  const coin = new Map(records.map((r) => [r.slot, rng()]));
  return records
    .map((r) => {
      const games = r.record.w + r.record.l + r.record.t;
      return { ...r, pct: games ? (r.record.w + r.record.t / 2) / games : 0, place: 0 };
    })
    .sort((a, b) => b.pct - a.pct || b.record.w - a.record.w || coin.get(a.slot)! - coin.get(b.slot)!)
    .map((r, i) => ({ ...r, place: i + 1 }));
}

/** Play the league. `rosters[i]` is draft slot i + 1. */
export function playSeason(opts: {
  rosters: SimPlayer[][];
  weeks: Week[];
  games: Actuals["games"];
  categories: readonly Category[];
  rng: Rng;
}): TeamResult[] {
  const n = opts.rosters.length;
  const order = shuffle(Array.from({ length: n }, (_, i) => i), opts.rng);
  const rounds = roundRobin(n);
  const empty = () => ({ w: 0, l: 0, t: 0 });
  const records = opts.rosters.map((_, i) => ({
    slot: i + 1,
    record: empty(),
    byCategory: Object.fromEntries(opts.categories.map((c) => [c, empty()])) as Record<Category, Record3>,
  }));

  opts.weeks.forEach((week, w) => {
    const totals = opts.rosters.map((roster) => weekTotals(week, roster, opts.games));
    for (const [x, y] of rounds[w % rounds.length]!) {
      const a = order[x]!;
      const b = order[y]!;
      const result = scoreMatchup(totals[a]!, totals[b]!, opts.categories);
      for (const cat of opts.categories) {
        bump(records[a]!.record, result[cat]);
        bump(records[a]!.byCategory[cat], result[cat]);
        bump(records[b]!.record, flip[result[cat]]);
        bump(records[b]!.byCategory[cat], flip[result[cat]]);
      }
    }
  });
  return standings(records, opts.rng);
}
