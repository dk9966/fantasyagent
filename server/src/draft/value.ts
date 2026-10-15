/**
 * Category value for 9-cat head-to-head. Pure functions, no I/O.
 *
 * Counting stats get a z-score against the draftable pool. Percentages are
 * volume weighted so a high-attempt shooter moves the needle more than a
 * low-attempt one. Every z is then scaled by the category's H2H variance
 * fraction (G-score-lite), which discounts noisy categories like steals.
 */
import {
  CATEGORIES,
  G_FRACTION,
  NEGATIVE_CATEGORIES,
  PERCENT_CATEGORIES,
  PERCENT_PARTS,
  rate,
  type Category,
  type StatLine,
} from "./categories.js";
import { SEASON_GAMES } from "../projections/blend.js";

export type CountingPool = { mean: number; std: number };
export type PercentPool = { meanAttempts: number; poolRate: number; impactStd: number };
export type Pool = {
  categories: Category[];
  size: number;
  counting: Partial<Record<Category, CountingPool>>;
  percent: Partial<Record<"FG%" | "FT%", PercentPool>>;
};

export type CategoryScores = Record<Category, number>;

function meanStd(values: number[]): { mean: number; std: number } {
  if (!values.length) return { mean: 0, std: 1 };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { mean, std: Math.sqrt(variance) || 1 };
}

function percentImpact(line: StatLine, cat: "FG%" | "FT%", pool: PercentPool): number {
  const { made, attempts } = PERCENT_PARTS[cat];
  if (pool.meanAttempts <= 0) return 0;
  return (line[attempts] / pool.meanAttempts) * (rate(line[made], line[attempts]) - pool.poolRate);
}

/** Means and spreads of the draftable pool `lines`, per category the league uses. */
export function buildPool(lines: StatLine[], categories: Category[] = [...CATEGORIES]): Pool {
  const pool: Pool = { categories, size: lines.length, counting: {}, percent: {} };
  for (const cat of categories) {
    if (PERCENT_CATEGORIES.has(cat)) {
      const pct = cat as "FG%" | "FT%";
      const { made, attempts } = PERCENT_PARTS[pct];
      const totalAttempts = lines.reduce((sum, l) => sum + l[attempts], 0);
      const totalMade = lines.reduce((sum, l) => sum + l[made], 0);
      const partial: PercentPool = {
        meanAttempts: lines.length ? totalAttempts / lines.length : 0,
        poolRate: rate(totalMade, totalAttempts),
        impactStd: 1,
      };
      partial.impactStd = meanStd(lines.map((l) => percentImpact(l, pct, partial))).std;
      pool.percent[pct] = partial;
    } else {
      pool.counting[cat] = meanStd(lines.map((l) => l[cat as keyof StatLine] as number));
    }
  }
  return pool;
}

/** Per-category G-lite scores for one per-game line. Categories outside the pool score 0. */
export function categoryScores(line: StatLine, pool: Pool): CategoryScores {
  const scores = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as CategoryScores;
  for (const cat of pool.categories) {
    let z: number;
    if (PERCENT_CATEGORIES.has(cat)) {
      const pct = cat as "FG%" | "FT%";
      const p = pool.percent[pct];
      z = p ? percentImpact(line, pct, p) / p.impactStd : 0;
    } else {
      const c = pool.counting[cat];
      z = c ? ((line[cat as keyof StatLine] as number) - c.mean) / c.std : 0;
    }
    if (NEGATIVE_CATEGORIES.has(cat)) z = -z;
    scores[cat] = z * G_FRACTION[cat];
  }
  return scores;
}

/** Sum of scores over the categories a build still cares about. */
export function valueUnder(scores: CategoryScores, punt: ReadonlySet<Category>, categories: Category[]): number {
  let total = 0;
  for (const cat of categories) {
    if (!punt.has(cat)) total += scores[cat];
  }
  return total;
}

/** Share of the schedule a player is expected to play. */
export function availabilityFactor(gp: number): number {
  return Math.max(0, Math.min(1, gp / SEASON_GAMES));
}

/**
 * Expected score per scheduled game: his per-game scores when he plays, the
 * empty box line's scores (`absent`) when he does not. Missed games are not
 * average games; they are far below the pool in every counting stat, so a
 * fragile star is worth much less than his per-game line.
 */
export function seasonScores(scores: CategoryScores, availability: number, absent: CategoryScores): CategoryScores {
  const out = { ...scores };
  for (const cat of CATEGORIES) out[cat] = availability * scores[cat] + (1 - availability) * absent[cat];
  return out;
}

export function sumScores(rows: CategoryScores[]): CategoryScores {
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as CategoryScores;
  for (const row of rows) {
    for (const cat of CATEGORIES) out[cat] += row[cat];
  }
  return out;
}
