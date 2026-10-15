import { EMPTY_LINE, type StatLine } from "../draft/categories.js";
import { MAKES, SEASON_GAMES, VOLUME_STATS, type ForecastModel } from "./model.js";

export type SeasonSoFar = {
  /** His box scores so far. */
  games: StatLine[];
  /** Games his team has played so far. */
  teamGames: number;
  /** Team games on the full schedule. */
  seasonGames?: number;
};

export type News = {
  /** The preseason line describes an old job: new team, rookie, or a credible role change. */
  freshRole?: boolean;
  /** Games he is known to miss from here. */
  gamesOut?: number;
};

export type InSeasonForecast = {
  /** Expected per-game line for the games he has left. */
  rest: StatLine;
  /** Expected average over the whole season: played games plus the rest. */
  season: StatLine;
  /** Expected games over the whole season. */
  gp: number;
  remaining: number;
};

/**
 * The padding method: what he has done, plus a fixed number of games of his
 * preseason line. Early on the preseason line dominates; by midseason his own
 * games do. Makes are padded with their attempts so percentages stay coherent.
 */
export function inSeasonForecast(
  prior: { perGame: StatLine; gp: number },
  soFar: SeasonSoFar,
  model: ForecastModel,
  news: News = {},
): InSeasonForecast {
  const n = soFar.games.length;
  const total = { ...EMPTY_LINE };
  for (const game of soFar.games) for (const key of Object.keys(total) as Array<keyof StatLine>) total[key] += game[key];

  const scale = news.freshRole ? model.freshRole : 1;
  const rest = { ...prior.perGame };
  const pad = (key: keyof StatLine, k: number) => {
    if (k + n > 0) rest[key] = (k * prior.perGame[key] + total[key]) / (k + n);
  };
  for (const stat of VOLUME_STATS) pad(stat, model.padding[stat] * scale);
  for (const { made, attempts } of MAKES) pad(made, model.padding[attempts] * scale);

  const seasonGames = soFar.seasonGames ?? SEASON_GAMES;
  const a = model.availabilityPadding;
  const preseasonRate = prior.gp / SEASON_GAMES;
  const availability = a + soFar.teamGames > 0 ? (a * preseasonRate + n) / (a + soFar.teamGames) : preseasonRate;
  const left = Math.max(0, seasonGames - soFar.teamGames - (news.gamesOut ?? 0));
  const remaining = Math.min(left, left * availability);

  const season = { ...EMPTY_LINE };
  for (const key of Object.keys(season) as Array<keyof StatLine>) {
    season[key] = n + remaining > 0 ? (total[key] + remaining * rest[key]) / (n + remaining) : rest[key];
  }
  return { rest, season, gp: n + remaining, remaining };
}
