import { CATEGORIES } from "../draft/categories.js";
import { buildBoard, type Board } from "../draft/board.js";
import { OUR_LEAGUE } from "../league.js";
import { INJURY_SLOTS, rosterSizeOf } from "../lineup/solver.js";
import { blendProjection } from "../projections/blend.js";
import type { Preseason } from "./types.js";

/** Our league's slots, with no IL because there are no adds. */
export const ROSTER_POSITIONS = OUR_LEAGUE.rosterPositions.filter((p) => !INJURY_SLOTS.has(p.position));

export const LEAGUE = {
  numTeams: OUR_LEAGUE.numTeams,
  rounds: rosterSizeOf(ROSTER_POSITIONS),
  regularWeeks: OUR_LEAGUE.regularSeasonWeeks,
  playoffRounds: OUR_LEAGUE.playoffRounds,
};

/**
 * The production board, built from preseason data only. A player the archived
 * projections omit is treated as out for the season: the notable omissions
 * (Tatum 2025-26, Bridges 2022-23) were already ruled out before opening night.
 */
export function preseasonBoard(preseason: Preseason, ages?: ReadonlyMap<string, number>): Board {
  const projected = preseason.players.map((row) => blendProjection(row, row.projection ? {} : { outForSeason: true }));
  return buildBoard({
    projected,
    categoryNames: [...CATEGORIES],
    numTeams: LEAGUE.numTeams,
    rosterSize: LEAGUE.rounds,
    ages,
  });
}
