/**
 * The two halves of a backtested season. The draft only ever receives
 * `Preseason`; only the season simulation receives `Actuals`. Keeping them
 * apart is what stops hindsight from leaking into the picks.
 */
import type { StatLine } from "../draft/categories.js";
import type { ProjectionRow } from "../projections/blend.js";

/** ESPN numbers a season by the year it ends: 2026 is 2025-26. */
export type Season = number;

export type Snapshot = { url: string; capturedAt: string; note?: string };

/** Everything known before opening night. */
export type Preseason = {
  season: Season;
  label: string;
  projections: Snapshot;
  adp: Snapshot | "espn";
  /** `adp` is a market rank (1 = first off the board), not raw ADP. */
  players: ProjectionRow[];
  /** How many of the top drafted players have an archived projection. */
  coverage: { checked: number; projected: number };
};

/** What actually happened. */
export type Actuals = {
  season: Season;
  /** ESPN scoring period to its US Eastern calendar date. */
  days: Array<{ period: number; date: string }>;
  /** Box score by player key, then scoring period. Only games played appear. */
  games: Record<string, Record<number, StatLine>>;
};
