import type { Projected } from "../projections/blend.js";
import { leagueCategories, type Category } from "./categories.js";
import { availabilityFactor, buildPool, categoryScores, type CategoryScores, type Pool } from "./value.js";

/** One player as the brain sees him: identity, market price, and category scores. */
export type BoardPlayer = {
  playerKey: string;
  name: string;
  team: string;
  positions: string[];
  adp: number | null;
  yahooRank: number | null;
  espnRank: number | null;
  injuryStatus: string | null;
  gp: number;
  /** Per-game G-lite scores by category. */
  scores: CategoryScores;
  /** Season availability multiplier applied to per-game value (0 when out for the season). */
  availability: number;
};

export type Board = {
  categories: Category[];
  pool: Pool;
  players: BoardPlayer[];
};

/** Rank the pool by ADP (unknown ADP sorts last, then by ESPN rank, then name). */
export function byMarket(a: { adp: number | null; espnRank: number | null; name: string }, b: typeof a): number {
  const adpA = a.adp ?? Number.POSITIVE_INFINITY;
  const adpB = b.adp ?? Number.POSITIVE_INFINITY;
  if (adpA !== adpB) return adpA - adpB;
  const rankA = a.espnRank ?? Number.POSITIVE_INFINITY;
  const rankB = b.espnRank ?? Number.POSITIVE_INFINITY;
  if (rankA !== rankB) return rankA - rankB;
  return a.name.localeCompare(b.name);
}

/**
 * Build the board. The pool Q used for means and spreads is the top
 * `numTeams x rosterSize x 1.15` players by market rank, per the G-score paper.
 */
export function buildBoard(opts: {
  projected: Projected[];
  categoryNames: string[];
  numTeams: number;
  rosterSize: number;
}): Board {
  const categories = leagueCategories(opts.categoryNames);
  const ranked = [...opts.projected].sort(byMarket);
  const poolSize = Math.max(1, Math.round(opts.numTeams * opts.rosterSize * 1.15));
  const poolLines = ranked
    .filter((p) => p.gp > 0)
    .slice(0, poolSize)
    .map((p) => p.perGame);
  const pool = buildPool(poolLines, categories);

  const players = ranked.map((p) => ({
    playerKey: p.playerKey,
    name: p.name,
    team: p.team,
    positions: p.positions,
    adp: p.adp ?? p.espnAdp,
    yahooRank: p.yahooRank,
    espnRank: p.espnRank,
    injuryStatus: p.injuryStatus,
    gp: p.gp,
    scores: categoryScores(p.perGame, pool),
    availability: availabilityFactor(p.gp),
  }));
  return { categories, pool, players };
}
