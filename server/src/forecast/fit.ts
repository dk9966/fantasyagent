/**
 * Fit the forecast on every backtest season and write model.json:
 *   pnpm --filter server forecast:fit
 * The backtest calls `fitModel` the same way, leaving one season out.
 */
import { writeFile } from "node:fs/promises";
import { EMPTY_LINE, type StatLine } from "../draft/categories.js";
import { SEASONS } from "../backtest/seasons.js";
import type { Actuals } from "../backtest/types.js";
import { featureVector, isFresh, select, type Feature } from "./features.js";
import { loadForecastSeason } from "./history.js";
import { inSeasonForecast, type SeasonSoFar } from "./inseason.js";
import { RISK_GAMES_MISSED, SEASON_GAMES, VOLUME_STATS, type ForecastModel, type Linear, type VolumeStat } from "./model.js";
import { preseasonForecast } from "./preseason.js";
import { logistic, ridge, robustRidge } from "./regression.js";
import type { ForecastInput, ForecastSeason } from "./types.js";

export type FitOptions = { rate: Feature[]; games: Feature[]; risk: Feature[]; lambda: number };

/**
 * Chosen by leave-one-season-out ablation (docs/forecast-plan.md). Per-game lines
 * have no bias term because the league-wide level drifts season to season.
 * Durability, rookie, and team change did not help the preseason numbers out of
 * sample; team change and rookie act in-season through `freshRole` instead.
 * Headline tone did not help per-game lines; the injury-headline share helps games
 * and risk slightly in every season.
 */
export const DEFAULT_FIT: FitOptions = {
  rate: ["market", "age"],
  games: ["bias", "market", "injuryNews"],
  risk: ["bias", "market", "projectedGames", "injuryNews"],
  lambda: 0.01,
};

/** Team games after which the in-season update is fitted and scored. */
export const CHECKPOINTS = [3, 5, 10, 20];
/** Fewer games than this say too little about a per-game rate to learn from. */
const MIN_RATE_GAMES = 10;
/** Rest-of-season targets need this many games to be worth scoring. */
export const MIN_REST_GAMES = 10;
/** Per-game noise falls with games played, but past this a season is as good as a full one. */
const FULL_WEIGHT_GAMES = 40;
const PADDING_GRID = [2, 3, 5, 7, 10, 12, 15, 20, 25, 30, 40, 50, 70, 100];
const FRESH_GRID = [0.25, 0.35, 0.5, 0.7, 1];
const AVAILABILITY_GRID = [3, 5, 10, 15, 20, 30, 40, 60, 80, 120];

export type Sample = {
  season: number;
  input: ForecastInput;
  openingDay: string;
  /** His box scores in order, each with its scoring period. */
  games: Array<{ period: number; line: StatLine }>;
  /** Scoring periods his opening team played; null when the team is unknown. */
  schedule: number[] | null;
};

/** Who the model learns from: anyone a deep draft would consider. */
export const inTrainingPool = (input: ForecastInput) => (input.marketRank ?? Infinity) <= 200 || input.projectionRank <= 200;
/** Who the backtest scores: players drafted in a 12-team league. */
export const inScoredPool = (input: ForecastInput) => input.marketRank != null && input.marketRank <= 150;

export function samples(seasons: Array<{ inputs: ForecastSeason; actuals: Actuals }>): Sample[] {
  return seasons.flatMap(({ inputs, actuals }) =>
    inputs.players.map((input) => ({
      season: inputs.season,
      input,
      openingDay: inputs.openingDay,
      games: Object.entries(actuals.games[input.playerKey] ?? {})
        .map(([period, line]) => ({ period: Number(period), line }))
        .sort((a, b) => a.period - b.period),
      schedule: inputs.teamGames[input.team] ?? null,
    })),
  );
}

export function average(lines: StatLine[]): StatLine {
  const out = { ...EMPTY_LINE };
  for (const line of lines) for (const key of Object.keys(out) as Array<keyof StatLine>) out[key] += line[key] / lines.length;
  return out;
}

/** His season cut after `teamGames` of his team's games. */
export function split(sample: Sample, teamGames: number): { soFar: SeasonSoFar; rest: StatLine[] } | null {
  if (!sample.schedule || sample.schedule.length <= teamGames) return null;
  const cutoff = sample.schedule[teamGames - 1]!;
  return {
    soFar: { games: sample.games.filter((g) => g.period <= cutoff).map((g) => g.line), teamGames, seasonGames: sample.schedule.length },
    rest: sample.games.filter((g) => g.period > cutoff).map((g) => g.line),
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/**
 * Ridge on the correction, not the level: y is (actual - baseline) and the design is
 * baseline x features, both divided by the stat's mean so one penalty fits every stat.
 * Shrinking toward zero then means shrinking toward the baseline. Per-game lines
 * fit absolute error (the typical season); games fit squared error (the
 * expected count, which is what season totals need).
 */
function fitCorrection(
  rows: Array<{ x: number[]; base: number; actual: number; weight: number }>,
  features: Feature[],
  lambda: number,
  loss: "absolute" | "squared",
): Linear {
  const scale = mean(rows.map((r) => r.base)) || 1;
  const coef = (loss === "absolute" ? robustRidge : ridge)(
    rows.map((r) => r.x.map((v) => (v * r.base) / scale)),
    rows.map((r) => (r.actual - r.base) / scale),
    rows.map((r) => r.weight),
    lambda,
  );
  return { features, coef };
}

function argmin(grid: number[], error: (value: number) => number): number {
  const errors = grid.map(error);
  return grid[errors.indexOf(Math.min(...errors))]!;
}

export function fitModel(all: Sample[], options: FitOptions = DEFAULT_FIT): ForecastModel {
  const { lambda } = options;
  const pool = all.filter((s) => inTrainingPool(s.input));
  const vector = new Map(pool.map((s) => [s, featureVector(s.input, s.openingDay)]));
  const played = pool.filter((s) => s.games.length >= MIN_RATE_GAMES);
  const actualLine = new Map(played.map((s) => [s, average(s.games.map((g) => g.line))]));

  const rates = Object.fromEntries(
    VOLUME_STATS.map((stat) => [
      stat,
      fitCorrection(
        played.map((s) => ({
          x: select(vector.get(s)!, options.rate),
          base: s.input.baseline.perGame[stat],
          actual: actualLine.get(s)![stat],
          weight: Math.min(s.games.length, FULL_WEIGHT_GAMES),
        })),
        options.rate,
        lambda,
        "absolute",
      ),
    ]),
  ) as Record<VolumeStat, Linear>;

  const games = fitCorrection(
    pool.map((s) => ({ x: select(vector.get(s)!, options.games), base: s.input.baseline.gp, actual: s.games.length, weight: 1 })),
    options.games,
    lambda,
    "squared",
  );

  const risk: Linear = {
    features: options.risk,
    coef: logistic(
      pool.map((s) => select(vector.get(s)!, options.risk)),
      pool.map((s) => (s.games.length <= SEASON_GAMES - RISK_GAMES_MISSED ? 1 : 0)),
      pool.map(() => 1),
      lambda,
    ),
  };

  const model: ForecastModel = {
    fittedOn: [...new Set(all.map((s) => s.season))].sort(),
    rates,
    games,
    risk,
    padding: Object.fromEntries(VOLUME_STATS.map((stat) => [stat, 10])) as Record<VolumeStat, number>,
    availabilityPadding: 20,
    freshRole: 1,
  };

  // In-season: every (player, checkpoint) with his preseason forecast as the prior.
  const cuts = pool.flatMap((s) => {
    const prior = preseasonForecast(s.input, s.openingDay, model);
    return CHECKPOINTS.flatMap((c) => {
      const cut = split(s, c);
      return cut ? [{ s, prior, cut }] : [];
    });
  });
  const scored = cuts
    .filter((c) => c.cut.rest.length >= MIN_REST_GAMES)
    .map((c) => ({ ...c, target: average(c.cut.rest), fresh: isFresh(c.s.input) }));
  const restError = (candidate: ForecastModel, stat: VolumeStat, rows: typeof scored) =>
    mean(rows.map((r) => Math.abs(inSeasonForecast(r.prior, r.cut.soFar, candidate, { freshRole: r.fresh }).rest[stat] - r.target[stat])));

  const settled = scored.filter((r) => !r.fresh);
  for (const stat of VOLUME_STATS) {
    model.padding[stat] = argmin(PADDING_GRID, (k) => restError({ ...model, padding: { ...model.padding, [stat]: k } }, stat, settled));
  }

  const fresh = scored.filter((r) => r.fresh);
  const statScale = Object.fromEntries(VOLUME_STATS.map((stat) => [stat, mean(fresh.map((r) => r.target[stat])) || 1]));
  model.freshRole = argmin(FRESH_GRID, (f) =>
    mean(VOLUME_STATS.map((stat) => restError({ ...model, freshRole: f }, stat, fresh) / statScale[stat]!)),
  );

  model.availabilityPadding = argmin(AVAILABILITY_GRID, (a) =>
    mean(cuts.map(({ prior, cut }) => Math.abs(inSeasonForecast(prior, cut.soFar, { ...model, availabilityPadding: a }).remaining - cut.rest.length))),
  );
  return model;
}

export const MODEL_FILE = new URL("model.json", import.meta.url);

async function main(): Promise<void> {
  const seasons = await Promise.all(Object.keys(SEASONS).map((s) => loadForecastSeason(Number(s))));
  const model = fitModel(samples(seasons));
  await writeFile(MODEL_FILE, `${JSON.stringify(model, null, 2)}\n`);
  console.log(`Fitted on ${model.fittedOn.join(", ")}; wrote ${MODEL_FILE.pathname}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
