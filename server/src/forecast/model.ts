import type { StatLine } from "../draft/categories.js";
import type { Feature } from "./features.js";

/** Stats the model moves. Makes follow attempts at the baseline's percentage. */
export const VOLUME_STATS = ["MIN", "PTS", "REB", "AST", "STL", "BLK", "3PM", "TO", "FGA", "FTA"] as const;
export type VolumeStat = (typeof VOLUME_STATS)[number];

export const MAKES: Array<{ made: keyof StatLine; attempts: VolumeStat }> = [
  { made: "FGM", attempts: "FGA" },
  { made: "FTM", attempts: "FTA" },
];

export const SEASON_GAMES = 82;
/** The injury risk we report: missing at least this many of the 82. */
export const RISK_GAMES_MISSED = 20;

export type Linear = { features: Feature[]; coef: number[] };

/** Everything fitted. `forecast:fit` writes it; nothing in it is hand-tuned. */
export type ForecastModel = {
  fittedOn: number[];
  /** Per stat: the per-game line is baseline x (1 + features . coef). */
  rates: Record<VolumeStat, Linear>;
  /** Expected games are baseline games x (1 + features . coef). */
  games: Linear;
  /** Log-odds of missing RISK_GAMES_MISSED or more games. */
  risk: Linear;
  /** Games of the preseason line added to what he has actually played, per stat. */
  padding: Record<VolumeStat, number>;
  /** Team games of preseason availability added to his games played out of team games. */
  availabilityPadding: number;
  /** Padding multiplier when the preseason line describes an old situation: new team, rookie, or role news. */
  freshRole: number;
};
