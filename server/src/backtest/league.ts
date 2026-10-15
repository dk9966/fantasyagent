import { CATEGORIES } from "../draft/categories.js";
import { buildBoard, type Board } from "../draft/board.js";
import { blendProjection } from "../projections/blend.js";
import type { Preseason } from "./types.js";

/** Yahoo's default 12-team 9-cat head-to-head league, with no IL because there are no adds. */
export const LEAGUE = {
  numTeams: 12,
  rounds: 13,
  weeks: 20,
  rosterPositions: [
    { position: "PG", count: 1 },
    { position: "SG", count: 1 },
    { position: "G", count: 1 },
    { position: "SF", count: 1 },
    { position: "PF", count: 1 },
    { position: "F", count: 1 },
    { position: "C", count: 2 },
    { position: "Util", count: 2 },
    { position: "BN", count: 3 },
  ],
} as const;

export const ROSTER_POSITIONS = LEAGUE.rosterPositions.map((p) => ({ ...p }));

/**
 * The production board, built from preseason data only. A player the archived
 * projections omit is treated as out for the season: the notable omissions
 * (Tatum 2025-26, Bridges 2022-23) were already ruled out before opening night.
 */
export function preseasonBoard(preseason: Preseason): Board {
  const projected = preseason.players.map((row) => blendProjection(row, row.projection ? {} : { outForSeason: true }));
  return buildBoard({
    projected,
    categoryNames: [...CATEGORIES],
    numTeams: LEAGUE.numTeams,
    rosterSize: LEAGUE.rounds,
  });
}
