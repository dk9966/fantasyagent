/**
 * Our bracket. The regular season counts every category, and that record only
 * has to finish in the top half. Each playoff week is won by taking more
 * categories than the other team, so a punt that locks five categories is
 * worth the category it gives away, as long as the team still makes the bracket.
 */
import { normalCdf } from "./matchup.js";

export type PlayoffFormat = {
  teams: number;
  /** Regular-season weeks whose category record sets the seeds. */
  regularWeeks: number;
  /** Rounds in the bracket. Each is one week. */
  rounds: number;
};

/**
 * Chance of finishing in the playoff spots when half the league qualifies, so
 * the cut is a .500 category record. Our record and a typical rival's both
 * wobble over `regularWeeks` weeks of category results.
 */
export function qualifyProb(catRate: number, format: PlayoffFormat, opts: { numTeams: number; categories: number }): number {
  if (format.teams >= opts.numTeams) return 1;
  const n = Math.max(1, format.regularWeeks * opts.categories);
  const p = Math.min(0.999, Math.max(0.001, catRate));
  const sd = Math.sqrt((p * (1 - p)) / n);
  // Eight of sixteen is the top half, so the seeding line is a .500 record.
  const cut = 0.5;
  return normalCdf((p - cut) / (sd * Math.SQRT2));
}

/** Chance of winning the title: make the bracket, then win every round. */
export function titleOdds(qualify: number, weekWin: number, rounds: number): number {
  return qualify * weekWin ** rounds;
}

/**
 * What the draft maximizes. Making the bracket is the whole first half, so a
 * punt that risks the seeding loses to a team that is safely in. Once both
 * teams are in, the higher chance of winning the playoff weeks ranks higher.
 */
export function playoffValue(qualify: number, weekWin: number, rounds: number): number {
  return qualify * (0.5 + 0.5 * weekWin ** rounds);
}
