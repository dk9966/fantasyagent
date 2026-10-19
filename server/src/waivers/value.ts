/**
 * Deterministic value math for add/drop. Pure functions, no I/O.
 * Units are league fantasy points per game unless stated otherwise.
 */

export const GAMES_PER_WEEK = 3.5;
const ROLE_MINUTES_JUMP = 0.25;
const ROLE_BUMP = 1.1;

export type ProjectionInput = {
  last5Avg: number | null;
  lastMonthAvg: number | null;
  seasonAvg: number | null;
  recentMinutes: number | null;
  seasonMinutes: number | null;
  teammateOutAtPosition: boolean;
  /** A reported role change, such as the starter ahead of him ruled out tonight, counts before the minutes show it. */
  confirmedRole?: boolean;
};

export type Projection = {
  perGame: number;
  minutesTrend: number | null;
  roleChange: boolean;
};

export function projectPerGame(input: ProjectionInput): Projection {
  const parts: Array<[number | null, number]> = [
    [input.last5Avg, 0.5],
    [input.lastMonthAvg, 0.3],
    [input.seasonAvg, 0.2],
  ];
  let weighted = 0;
  let weight = 0;
  for (const [value, w] of parts) {
    if (value == null) continue;
    weighted += value * w;
    weight += w;
  }
  const base = weight > 0 ? weighted / weight : 0;

  const minutesTrend =
    input.recentMinutes != null && input.seasonMinutes != null && input.seasonMinutes > 0
      ? input.recentMinutes / input.seasonMinutes - 1
      : null;
  const roleChange =
    input.confirmedRole === true ||
    (minutesTrend != null && minutesTrend >= ROLE_MINUTES_JUMP && input.teammateOutAtPosition);

  return {
    perGame: roleChange ? base * ROLE_BUMP : base,
    minutesTrend,
    roleChange,
  };
}

export type DaySlot = {
  date: string;
  teamsPlaying: Set<string>;
  /** Starting slots not filled by a rostered player with a game that day. */
  openSlots: number;
  /** Lowest projection among rostered players who have a game that day. */
  lowestStarterProj: number;
};

export function usableGames(teamAbbr: string, perGame: number, days: DaySlot[]): number {
  let n = 0;
  for (const day of days) {
    if (!day.teamsPlaying.has(teamAbbr)) continue;
    if (day.openSlots > 0 || perGame > day.lowestStarterProj) n += 1;
  }
  return n;
}

export function scheduledGames(teamAbbr: string, days: DaySlot[]): number {
  return days.filter((day) => day.teamsPlaying.has(teamAbbr)).length;
}

export type PointsGain = { weekGainPoints: number; weekGainGames: number; rosGain: number };

export function pointsGain(opts: {
  addPerGame: number;
  addGames: number;
  dropPerGame: number;
  dropGames: number;
  weeksLeft: number;
}): PointsGain {
  return {
    weekGainPoints: opts.addPerGame * opts.addGames - opts.dropPerGame * opts.dropGames,
    weekGainGames: opts.addGames - opts.dropGames,
    rosGain: (opts.addPerGame - opts.dropPerGame) * GAMES_PER_WEEK * opts.weeksLeft,
  };
}

/** Stats and modifiers are both keyed by Yahoo display name (PTS, REB, ST, 3PTM, ...). */
export function fantasyPointsFor(stats: Record<string, number>, modifiers: Record<string, number>): number | null {
  let total = 0;
  let matched = 0;
  for (const [name, weight] of Object.entries(modifiers)) {
    const value = stats[name.toUpperCase()];
    if (value == null) continue;
    total += value * weight;
    matched += 1;
  }
  return matched ? total : null;
}

export type CategoryPool = Record<string, { mean: number; std: number }>;

export function categoryPool(rows: Array<Record<string, number>>, categories: string[]): CategoryPool {
  const pool: CategoryPool = {};
  for (const cat of categories) {
    const values = rows.map((r) => r[cat]).filter((v): v is number => v != null && Number.isFinite(v));
    if (!values.length) continue;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    pool[cat] = { mean, std: Math.sqrt(variance) || 1 };
  }
  return pool;
}

const NEGATIVE_CATEGORIES = new Set(["TO"]);

export function categoryZ(stats: Record<string, number>, pool: CategoryPool): Record<string, number> {
  const z: Record<string, number> = {};
  for (const [cat, { mean, std }] of Object.entries(pool)) {
    const value = stats[cat];
    if (value == null) continue;
    const raw = (value - mean) / std;
    z[cat] = NEGATIVE_CATEGORIES.has(cat) ? -raw : raw;
  }
  return z;
}

/** Weight a category higher the further our team sits below the league median in it. */
export function categoryWeights(
  teamTotals: Record<string, number>,
  leagueMedians: Record<string, number>,
): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const [cat, median] of Object.entries(leagueMedians)) {
    const ours = teamTotals[cat];
    if (ours == null || median === 0) {
      weights[cat] = 1;
      continue;
    }
    const deficit = NEGATIVE_CATEGORIES.has(cat) ? (ours - median) / Math.abs(median) : (median - ours) / Math.abs(median);
    weights[cat] = Math.min(2, 1 + Math.max(0, deficit));
  }
  return weights;
}

export function categoryGain(
  addZ: Record<string, number>,
  dropZ: Record<string, number>,
  weights: Record<string, number>,
): number {
  let total = 0;
  for (const cat of new Set([...Object.keys(addZ), ...Object.keys(dropZ)])) {
    const w = weights[cat] ?? 1;
    total += w * ((addZ[cat] ?? 0) - (dropZ[cat] ?? 0));
  }
  return total;
}
