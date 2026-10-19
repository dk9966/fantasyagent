/**
 * Team budgets. A team has 240 minutes a night and only so many shots,
 * rebounds, and assists to hand out, but each player is projected on his own,
 * so a team's projections can add up to more than it will produce.
 *
 * Every projection source runs over in total (games are optimistic across the
 * board), so a team is only crowded or thin relative to the median team.
 *
 * Minutes move through the bench first. A crowded rotation gives back all of its
 * excess, since 240 minutes is a hard limit. A thin one, often thin because a
 * player is hurt, fills half its gap; the other half belongs to players nobody
 * projected. Then each shared stat's season total is compared with what the team
 * produced last season (half-way to the league average), and the gap is split
 * between the projections and that budget, since both are estimates, and spread
 * over everyone in proportion to his share.
 */
import { isRecord } from "../projections/espn.js";
import { normalizeAbbr } from "../nba/schedule.js";
import type { StatLine } from "../draft/categories.js";

/** Stats teammates split among themselves. Steals and blocks are individual skill, so they have no team budget. */
export const BUDGET_STATS = ["FGA", "FTA", "REB", "AST"] as const;
export type BudgetStat = (typeof BUDGET_STATS)[number];
export type TeamRates = Record<BudgetStat, number>;

/** What moves with each budget stat: makes, so percentages hold, and threes and turnovers with shots. */
const MOVES_WITH: Record<BudgetStat, Array<keyof StatLine>> = {
  FGA: ["FGA", "FGM", "3PM", "TO"],
  FTA: ["FTA", "FTM"],
  REB: ["REB"],
  AST: ["AST"],
};

/** A full load. Players at it neither lose minutes to a crowded rotation nor gain them from a thin one. */
const STARTER_MINUTES = 36;
/** No one's minutes move by more than this share. */
const MAX_MINUTES_SHIFT = 0.4;
/** Share of a thin rotation's gap its projected players fill. */
const GAP_FILL = 0.5;
/** A usage budget never moves a stat by more than this share. */
const MAX_USAGE_SHIFT = 0.15;
/** Weight on the team's own rates last season; the rest is the league average. Team rates repeat about half as much year to year. */
const HISTORY_WEIGHT = 0.5;

export type RosterLine = { id: string; team: string; perGame: StatLine; gp: number };

export type TeamLoad = {
  team: string;
  players: number;
  /** Projected minutes against the median team's. Above 1 is a crowded rotation, below 1 a thin one. */
  minutesLoad: number;
  /** Season totals after the minutes shift against the team's expected totals, relative to the median team. */
  crowding: TeamRates;
  /** What each budget stat was multiplied by. */
  usageFactor: TeamRates;
};

export type TeamShift = { minutesFactor: number; usageFactor: TeamRates };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (!sorted.length) return 0;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) out.set(key(item), [...(out.get(key(item)) ?? []), item]);
  return out;
}

const seasonMinutes = (line: RosterLine) => line.gp * line.perGame.MIN;

/**
 * Move `change` season minutes onto (positive) or off (negative) a rotation,
 * bench first. Each player's share grows with his minutes and with how far he
 * sits below a full load. No one moves more than MAX_MINUTES_SHIFT of his own
 * minutes or is pushed past a full load. Returns per-player factors.
 */
export function shiftRotation(lines: RosterLine[], change: number): number[] {
  const minutes = lines.map(seasonMinutes);
  const weight = lines.map((l, i) => minutes[i]! * Math.max(0, 1 - l.perGame.MIN / STARTER_MINUTES));
  const cap = lines.map((l, i) =>
    change < 0 ? minutes[i]! * MAX_MINUTES_SHIFT : Math.min(minutes[i]! * MAX_MINUTES_SHIFT, l.gp * Math.max(0, STARTER_MINUTES - l.perGame.MIN)),
  );
  const movedAt = (lambda: number) => weight.map((w, i) => Math.min(cap[i]!, lambda * w));
  const total = (lambda: number) => movedAt(lambda).reduce((a, b) => a + b, 0);
  const target = Math.abs(change);

  let lo = 0;
  let hi = 1;
  while (total(hi) < target && hi < 1e6) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (total(mid) < target) lo = mid;
    else hi = mid;
  }
  return movedAt(hi).map((moved, i) => (minutes[i]! > 0 ? 1 + (Math.sign(change) * moved) / minutes[i]! : 1));
}

const ones = (): TeamRates => Object.fromEntries(BUDGET_STATS.map((s) => [s, 1])) as TeamRates;

/** Reconcile every team's projections with its budgets. Pure. */
export function reconcileTeams(
  lines: RosterLine[],
  lastSeason: Record<string, TeamRates>,
): { players: Map<string, TeamShift>; teams: TeamLoad[] } {
  const byTeam = groupBy(lines.filter((l) => l.team && l.gp > 0), (l) => l.team);
  const teamMinutes = new Map([...byTeam].map(([team, roster]) => [team, roster.reduce((sum, l) => sum + seasonMinutes(l), 0)]));
  const typicalMinutes = median([...teamMinutes.values()]);

  const minutesFactor = new Map<string, number>();
  for (const [team, roster] of byTeam) {
    const gap = typicalMinutes - teamMinutes.get(team)!;
    const factors = shiftRotation(roster, gap > 0 ? gap * GAP_FILL : gap);
    roster.forEach((l, i) => minutesFactor.set(l.id, factors[i]!));
  }

  const known = Object.values(lastSeason);
  const league = Object.fromEntries(
    BUDGET_STATS.map((s) => [s, known.reduce((sum, t) => sum + t[s], 0) / Math.max(1, known.length)]),
  ) as TeamRates;

  const ratio = new Map<string, TeamRates>();
  for (const [team, roster] of byTeam) {
    const history = lastSeason[team];
    const rates = {} as TeamRates;
    for (const s of BUDGET_STATS) {
      const produced = roster.reduce((sum, l) => sum + l.gp * l.perGame[s] * minutesFactor.get(l.id)!, 0);
      const expected = history ? HISTORY_WEIGHT * history[s] + (1 - HISTORY_WEIGHT) * league[s] : league[s];
      rates[s] = expected > 0 ? produced / expected : 1;
    }
    ratio.set(team, rates);
  }
  const typicalRatio = Object.fromEntries(
    BUDGET_STATS.map((s) => [s, median([...ratio.values()].map((r) => r[s]))]),
  ) as TeamRates;

  const teams: TeamLoad[] = [];
  const usage = new Map<string, TeamRates>();
  for (const [team, roster] of byTeam) {
    const crowding = {} as TeamRates;
    const usageFactor = ones();
    for (const s of BUDGET_STATS) {
      crowding[s] = ratio.get(team)![s] / typicalRatio[s];
      usageFactor[s] = Math.min(1 + MAX_USAGE_SHIFT, Math.max(1 - MAX_USAGE_SHIFT, 1 / Math.sqrt(crowding[s])));
    }
    usage.set(team, usageFactor);
    teams.push({ team, players: roster.length, minutesLoad: teamMinutes.get(team)! / typicalMinutes, crowding, usageFactor });
  }

  const players = new Map<string, TeamShift>();
  for (const l of lines) {
    players.set(l.id, { minutesFactor: minutesFactor.get(l.id) ?? 1, usageFactor: usage.get(l.team) ?? ones() });
  }
  return { players, teams: teams.sort((a, b) => a.team.localeCompare(b.team)) };
}

/** Apply a team shift to a per-game line. Points follow the makes they come from. */
export function applyShift(line: StatLine, shift: TeamShift): StatLine {
  const out = { ...line, MIN: line.MIN * shift.minutesFactor };
  for (const s of BUDGET_STATS) {
    for (const key of MOVES_WITH[s]) out[key] = line[key] * shift.minutesFactor * shift.usageFactor[s];
  }
  const pointsFrom = (l: StatLine) => 2 * l.FGM + l["3PM"] + l.FTM;
  const before = pointsFrom(line);
  out.PTS = before > 0 ? line.PTS * (pointsFrom(out) / before) : line.PTS * shift.minutesFactor;
  return out;
}

/** ESPN's team statistics (statistics/byteam) to per-game rates. Opponent blocks are skipped. */
export function parseTeamStats(json: unknown): Record<string, TeamRates> {
  const names: Partial<Record<string, BudgetStat>> = {
    avgFieldGoalsAttempted: "FGA",
    avgFreeThrowsAttempted: "FTA",
    avgRebounds: "REB",
    avgAssists: "AST",
  };
  const categories = isRecord(json) && Array.isArray(json.categories) ? json.categories : [];
  const teams = isRecord(json) && Array.isArray(json.teams) ? json.teams : [];
  const out: Record<string, TeamRates> = {};
  for (const entry of teams) {
    if (!isRecord(entry) || !isRecord(entry.team) || !Array.isArray(entry.categories)) continue;
    const rates = {} as Partial<TeamRates>;
    entry.categories.forEach((block, i) => {
      const labels = isRecord(categories[i]) ? categories[i].names : null;
      if (!Array.isArray(labels) || !isRecord(block) || !Array.isArray(block.values)) return;
      labels.forEach((label, j) => {
        const stat = names[String(label)];
        const value = Number((block.values as unknown[])[j]);
        if (stat && rates[stat] === undefined && Number.isFinite(value)) rates[stat] = value;
      });
    });
    if (BUDGET_STATS.every((s) => rates[s] !== undefined)) out[normalizeAbbr(String(entry.team.abbreviation))] = rates as TeamRates;
  }
  return out;
}
