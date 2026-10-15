import type { StatLine } from "../draft/categories.js";

/** What is known about a player the night before the opener. Live and backtest both produce this. */
export type ForecastInput = {
  playerKey: string;
  name: string;
  team: string;
  /** The consensus projection we correct, per game, with its projected games. */
  baseline: { perGame: StatLine; gp: number };
  /** 1 = best by the baseline projection. */
  projectionRank: number;
  /** 1 = first off the board in real drafts; null when undrafted. */
  marketRank: number | null;
  birthDate: string | null;
  teamChanged: boolean;
  /** Games played in each of the three prior seasons, most recent first; null when he played none. */
  priorGames: Array<number | null>;
  /** Headlines about him in the weeks before the opener; null when not searched. */
  headlines: string[] | null;
};

/** One backtest season of inputs. Results come from the draft backtest's `Actuals`. */
export type ForecastSeason = {
  season: number;
  label: string;
  /** US Eastern date of opening night. */
  openingDay: string;
  players: ForecastInput[];
  /** Scoring periods each team played, in order. */
  teamGames: Record<string, number[]>;
};
