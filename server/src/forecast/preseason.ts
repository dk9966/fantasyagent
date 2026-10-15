import type { StatLine } from "../draft/categories.js";
import { featureVector, select, type Feature, type FeatureVector } from "./features.js";
import { MAKES, SEASON_GAMES, VOLUME_STATS, type ForecastModel, type Linear } from "./model.js";
import { dot, sigmoid } from "./regression.js";
import type { ForecastInput } from "./types.js";

/** No single season's evidence moves a per-game stat by more than a quarter. */
const MAX_RATE_SHIFT = 0.25;

export type Reason = { feature: Feature; points: number; minutes: number; games: number };

export type PreseasonForecast = {
  perGame: StatLine;
  gp: number;
  /** Chance he misses RISK_GAMES_MISSED or more games. */
  risk: number;
  /** What each feature did to points, minutes, and games, largest first. */
  reasons: Reason[];
};

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

function apply(model: Linear, x: FeatureVector): number {
  return dot(select(x, model.features), model.coef);
}

function part(model: Linear, x: FeatureVector, feature: Feature): number {
  const i = model.features.indexOf(feature);
  return i < 0 ? 0 : model.coef[i]! * x[feature];
}

/** Baseline line with each volume stat scaled by its factor; makes keep the baseline percentage. */
export function scaleBaseline(base: StatLine, factor: (stat: (typeof VOLUME_STATS)[number]) => number): StatLine {
  const out = { ...base };
  for (const stat of VOLUME_STATS) out[stat] = base[stat] * factor(stat);
  for (const { made, attempts } of MAKES) out[made] = base[attempts] > 0 ? (base[made] * out[attempts]) / base[attempts] : 0;
  return out;
}

export function preseasonForecast(input: ForecastInput, openingDay: string, model: ForecastModel): PreseasonForecast {
  const x = featureVector(input, openingDay);
  const base = input.baseline;
  const perGame = scaleBaseline(base.perGame, (stat) => 1 + clamp(apply(model.rates[stat], x), -MAX_RATE_SHIFT, MAX_RATE_SHIFT));
  const gp = clamp(base.gp * (1 + apply(model.games, x)), 0, SEASON_GAMES);

  const features = new Set<Feature>([...model.rates.PTS.features, ...model.rates.MIN.features, ...model.games.features]);
  const reasons = [...features]
    .map((feature) => ({
      feature,
      points: base.perGame.PTS * part(model.rates.PTS, x, feature),
      minutes: base.perGame.MIN * part(model.rates.MIN, x, feature),
      games: base.gp * part(model.games, x, feature),
    }))
    .filter((r) => Math.abs(r.points) >= 0.05 || Math.abs(r.minutes) >= 0.05 || Math.abs(r.games) >= 0.5)
    .sort((a, b) => Math.abs(b.points) + Math.abs(b.games) / 5 - (Math.abs(a.points) + Math.abs(a.games) / 5));

  return { perGame, gp, risk: sigmoid(apply(model.risk, x)), reasons };
}
