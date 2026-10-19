/**
 * Head-to-head matchup math. A team's strength in a category is the sum of its
 * players' G-scores, and the weekly gap between two rosters is roughly normal.
 * What a week is worth depends on the league: under head-to-head categories
 * every category is a win or a loss, under one-win only the week is.
 */
import type { BoardPlayer } from "./board.js";
import { CATEGORIES, G_FRACTION, type Category } from "./categories.js";
import type { CategoryScores } from "./value.js";

export type Scoring = "categories" | "week";

/** Yahoo's `scoring_type`: "headone" counts one win a week; plain "head" counts every category. */
export function scoringOf(yahooScoringType: string): Scoring {
  return yahooScoringType === "headone" ? "week" : "categories";
}

function choose(n: number, k: number): number {
  let out = 1;
  for (let i = 1; i <= k; i += 1) out = (out * (n - k + i)) / i;
  return out;
}

/**
 * How much winning percentage a small, even edge in every category is worth.
 * Each-category scoring passes it through one for one; one-win scoring
 * magnifies it by the slope of the majority rule at even odds,
 * n * C(n - 1, floor(n / 2)) / 2^(n - 1): about 2.46 for nine categories.
 * Margins written in category units scale by this.
 */
export function leverage(scoring: Scoring, numCategories: number): number {
  if (scoring === "categories") return 1;
  const n = numCategories;
  return (n * choose(n - 1, Math.floor(n / 2))) / 2 ** (n - 1);
}

/**
 * Spread of the weekly gap between two known rosters, in G units. A G-score's
 * denominator mixes player-to-player and week-to-week variance; once both
 * rosters are known only the week-to-week share is left, 1 - f^2 of it for
 * variance fraction f, summed over 2N players (arXiv 2307.02188, appendix A).
 */
export function categorySpread(cat: Category, rosterSize: number): number {
  const f = G_FRACTION[cat];
  return Math.sqrt(2 * rosterSize * (1 - f * f));
}

/** Standard normal CDF via Abramowitz and Stegun 7.1.26 (error below 1.5e-7). */
export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Category totals for a roster over the season, missed games included. */
export function teamTotals(roster: BoardPlayer[]): CategoryScores {
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as CategoryScores;
  for (const player of roster) {
    for (const cat of CATEGORIES) out[cat] += player.season[cat];
  }
  return out;
}

export type Matchup = {
  /** Our chance of winning each category in a week. */
  categories: Partial<Record<Category, number>>;
  expectedCats: number;
  /** Our chance of winning the week on categories; a tie counts half. */
  winProb: number;
  /** Expected share of the week's record that is ours, under the league's scoring. */
  winPct: number;
};

export function matchup(
  ours: CategoryScores,
  theirs: CategoryScores,
  opts: { categories: Category[]; rosterSize: number; scoring: Scoring },
): Matchup {
  const { categories, rosterSize } = opts;
  const probs = categories.map((cat) => normalCdf((ours[cat] - theirs[cat]) / categorySpread(cat, rosterSize)));

  // Distribution of categories won: each category is its own coin.
  let won = [1];
  for (const p of probs) {
    const next = new Array<number>(won.length + 1).fill(0);
    won.forEach((q, k) => {
      next[k]! += q * (1 - p);
      next[k + 1]! += q * p;
    });
    won = next;
  }
  const n = categories.length;
  const winProb = won.reduce((sum, q, k) => sum + (2 * k > n ? q : 2 * k === n ? q / 2 : 0), 0);
  const expectedCats = probs.reduce((a, b) => a + b, 0);

  return {
    categories: Object.fromEntries(categories.map((cat, i) => [cat, probs[i]!])),
    expectedCats,
    winProb,
    winPct: opts.scoring === "week" ? winProb : expectedCats / n,
  };
}
