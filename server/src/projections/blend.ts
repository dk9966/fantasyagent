import { EMPTY_LINE, scaleLine, type StatLine } from "../draft/categories.js";

/** One stored player row: identity plus the raw per-game lines we blend from. */
export type ProjectionRow = {
  playerKey: string;
  name: string;
  team: string;
  positions: string[];
  espnId: string | null;
  adp: number | null;
  espnAdp: number | null;
  yahooRank: number | null;
  espnRank: number | null;
  injuryStatus: string | null;
  projection: { perGame: StatLine; gp: number } | null;
  lastSeason: { perGame: StatLine; gp: number } | null;
};

/** Bounded, typed effects that intel is allowed to have on the numbers. */
export type Adjustment = {
  gamesOut?: number;
  /** Fractional change in minutes and counting stats, clamped to +/- MAX_MINUTES_SHIFT. */
  minutesShift?: number;
  outForSeason?: boolean;
};

export type Projected = ProjectionRow & {
  perGame: StatLine;
  gp: number;
  applied: Required<Adjustment>;
};

const PROJECTION_WEIGHT = 0.6;
const LAST_SEASON_WEIGHT = 0.4;
/** Below this many games the prior season is too thin to anchor on. */
const MIN_ANCHOR_GAMES = 20;
const DEFAULT_GP = 65;
export const MAX_MINUTES_SHIFT = 0.15;
export const SEASON_GAMES = 82;

function weighted(parts: Array<[StatLine, number]>): StatLine {
  const out: StatLine = { ...EMPTY_LINE };
  const total = parts.reduce((sum, [, w]) => sum + w, 0);
  for (const [line, w] of parts) {
    for (const key of Object.keys(out) as Array<keyof StatLine>) {
      out[key] += (line[key] * w) / total;
    }
  }
  return out;
}

export function clampShift(shift: number): number {
  return Math.max(-MAX_MINUTES_SHIFT, Math.min(MAX_MINUTES_SHIFT, shift));
}

/**
 * Games projections run optimistic for players who have been hurt, so last
 * season's count tempers them on the same 60/40 split as the stats. A thin
 * prior season is no anchor for per-game stats, but it is the durability signal.
 */
function expectedGames(row: ProjectionRow, anchor: ProjectionRow["lastSeason"]): number {
  if (row.projection && row.lastSeason) return PROJECTION_WEIGHT * row.projection.gp + LAST_SEASON_WEIGHT * row.lastSeason.gp;
  return row.projection?.gp ?? anchor?.gp ?? DEFAULT_GP;
}

/** Blend sources, then apply intel. Pure; safe to call on every board refresh. */
export function blendProjection(row: ProjectionRow, adjustment: Adjustment = {}): Projected {
  const anchor = row.lastSeason && row.lastSeason.gp >= MIN_ANCHOR_GAMES ? row.lastSeason : null;
  const parts: Array<[StatLine, number]> = [];
  if (row.projection) parts.push([row.projection.perGame, PROJECTION_WEIGHT]);
  if (anchor) parts.push([anchor.perGame, row.projection ? LAST_SEASON_WEIGHT : 1]);
  if (!parts.length && row.lastSeason) parts.push([row.lastSeason.perGame, 1]);

  const applied: Required<Adjustment> = {
    gamesOut: Math.max(0, Math.round(adjustment.gamesOut ?? 0)),
    minutesShift: clampShift(adjustment.minutesShift ?? 0),
    outForSeason: Boolean(adjustment.outForSeason),
  };

  const base = parts.length ? weighted(parts) : { ...EMPTY_LINE };
  const perGame = applied.minutesShift ? scaleLine(base, 1 + applied.minutesShift) : base;
  const gp = applied.outForSeason ? 0 : Math.max(0, Math.min(SEASON_GAMES, expectedGames(row, anchor) - applied.gamesOut));

  return { ...row, perGame, gp, applied };
}
