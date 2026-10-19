import type { Projected } from "../projections/blend.js";
import { EMPTY_LINE, leagueCategories, type Category, type StatLine } from "./categories.js";
import { availabilityFactor, buildPool, categoryScores, seasonScores, type CategoryScores, type Pool } from "./value.js";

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
  /** Projected per-game line the category scores were built from. */
  line: StatLine;
  /** Per-game G-lite scores by category, for the games he plays. */
  scores: CategoryScores;
  /** Share of the schedule he is expected to play (0 when out for the season), capped by his market price. */
  availability: number;
  /** Expected scores per scheduled game, a missed game scoring as an empty box line. What a roster is built from. */
  season: CategoryScores;
  /** Games his NBA team plays in the playoff weeks, when the schedule is known. */
  playoffGames?: number;
  /** Age on opening night, when known. */
  age?: number | null;
  /** Projected minutes a night minus last season's, when last season is a real sample. */
  minutesJump?: number | null;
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

/** Last season needs this many games to anchor a minutes change. */
const MIN_JUMP_GAMES = 20;

function minutesJump(p: Projected): number | null {
  if (!p.projection || !p.lastSeason || p.lastSeason.gp < MIN_JUMP_GAMES) return null;
  return p.projection.perGame.MIN - p.lastSeason.perGame.MIN;
}

/** The pool Q used for means and spreads: every drafted player plus 15%, per the G-score paper. */
export function poolSizeOf(numTeams: number, rosterSize: number): number {
  return Math.max(1, Math.round(numTeams * rosterSize * 1.15));
}

/**
 * Build the board. Means and spreads come from the top `poolSizeOf` players by market rank.
 *
 * The market prices health news projections never see: players it ranks well
 * below our value miss about twice as many games as projected. So a player is
 * never worth more than the value at his market slot, and the difference comes
 * off his expected games, leaving his per-game profile intact for build fit.
 */
export function buildBoard(opts: {
  projected: Projected[];
  categoryNames: string[];
  numTeams: number;
  rosterSize: number;
  /** Age on opening night by player key. */
  ages?: ReadonlyMap<string, number>;
}): Board {
  const categories = leagueCategories(opts.categoryNames);
  const ranked = [...opts.projected].sort(byMarket);
  const poolLines = ranked
    .filter((p) => p.gp > 0)
    .slice(0, poolSizeOf(opts.numTeams, opts.rosterSize))
    .map((p) => p.perGame);
  const pool = buildPool(poolLines, categories);
  const absent = categoryScores(EMPTY_LINE, pool);
  const total = (s: CategoryScores) => categories.reduce((sum, cat) => sum + s[cat], 0);

  const scored = ranked.map((p) => {
    const scores = categoryScores(p.perGame, pool);
    const availability = availabilityFactor(p.gp);
    return { p, scores, availability, value: total(seasonScores(scores, availability, absent)) };
  });
  const valueAtSlot = scored.map((s) => s.value).sort((a, b) => b - a);

  const players = scored.map(({ p, scores, availability: projected, value }, slot) => {
    const edge = total(scores) - total(absent);
    const priced = valueAtSlot[slot] ?? value;
    const atPrice = p.adp != null && edge > 0 ? Math.max(0, (priced - total(absent)) / edge) : projected;
    const availability = Math.min(projected, atPrice);
    return {
      playerKey: p.playerKey,
      name: p.name,
      team: p.team,
      positions: p.positions,
      adp: p.adp ?? p.espnAdp,
      yahooRank: p.yahooRank,
      espnRank: p.espnRank,
      injuryStatus: p.injuryStatus,
      gp: p.gp,
      line: p.perGame,
      scores,
      availability,
      season: seasonScores(scores, availability, absent),
      age: opts.ages?.get(p.playerKey) ?? null,
      minutesJump: minutesJump(p),
    };
  });
  return { categories, pool, players };
}
