import { toneOf } from "./tone.js";
import type { ForecastInput } from "./types.js";

/**
 * Every feature is centered so zero means "no reason to doubt the baseline",
 * which makes each correction readable as a sum of named reasons.
 */
export const FEATURES = [
  "bias",
  "market",
  "age",
  "teamChanged",
  "rookie",
  "durability",
  "projectedGames",
  "tone",
  "injuryNews",
] as const;
export type Feature = (typeof FEATURES)[number];
export type FeatureVector = Record<Feature, number>;

/** Undrafted players sit just past the last pick of a deep draft. */
const UNDRAFTED_RANK = 200;
const PEAK_AGE = 27;
const AVERAGE_GAMES = 65;
/** Headlines of silence added to his news, so two stories cannot read as a trend. */
const NEWS_PRIOR = 5;
/** One draft round, so a few spots apart at the top of the board is not read as a big disagreement. */
const RANK_OFFSET = 12;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

export function ageOn(birthDate: string | null, isoDate: string): number | null {
  if (!birthDate) return null;
  const years = (Date.parse(isoDate) - Date.parse(birthDate)) / YEAR_MS;
  return Number.isFinite(years) ? years : null;
}

export function isRookie(input: ForecastInput): boolean {
  return input.priorGames.every((g) => g == null);
}

/** The preseason line describes an old job, so his own games should count for more. */
export function isFresh(input: ForecastInput): boolean {
  return input.teamChanged || isRookie(input);
}

export function featureVector(input: ForecastInput, openingDay: string): FeatureVector {
  const age = ageOn(input.birthDate, openingDay);
  const played = input.priorGames.filter((g): g is number => g != null);
  const rookie = isRookie(input);
  const tone = toneOf(input.headlines ?? []);
  const news = tone.headlines + NEWS_PRIOR;
  return {
    bias: 1,
    // Log ratio of ranks: +0.7 means the market takes him about twice as early as the projection would.
    market: clamp(Math.log((input.projectionRank + RANK_OFFSET) / ((input.marketRank ?? UNDRAFTED_RANK) + RANK_OFFSET)), -1.5, 1.5),
    age: age == null ? 0 : clamp((age - PEAK_AGE) / 5, -1.5, 1.5),
    teamChanged: input.teamChanged && !rookie ? 1 : 0,
    rookie: rookie ? 1 : 0,
    durability: played.length ? clamp((played.reduce((a, b) => a + b, 0) / played.length - AVERAGE_GAMES) / 15, -2, 1.2) : 0,
    projectedGames: (input.baseline.gp - 70) / 10,
    tone: (tone.positive - tone.negative) / news,
    injuryNews: tone.injury / news,
  };
}

export function select(vector: FeatureVector, names: readonly Feature[]): number[] {
  return names.map((name) => vector[name]);
}
