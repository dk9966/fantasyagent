/**
 * Our Yahoo league (ID 34027), copied from its settings page because the app has no Yahoo key yet.
 * Local drafts default to it and the draft backtest plays it.
 */
export const OUR_LEAGUE = {
  name: "26-27 Fantasy Basketball",
  numTeams: 16,
  /** Regular season: each category is a win, loss, or tie, and that record seeds the bracket. */
  scoringType: "head",
  /** Weeks 1-19. The top half of the standings make the playoffs. */
  regularSeasonWeeks: 19,
  playoffTeams: 8,
  /** Weeks 20, 21, and 22, one round each. More categories wins the week; a tie goes to the higher seed; the remaining teams are reseeded. */
  playoffRounds: 3,
  rosterPositions: [
    { position: "PG", count: 1 },
    { position: "SG", count: 1 },
    { position: "G", count: 1 },
    { position: "SF", count: 1 },
    { position: "PF", count: 1 },
    { position: "F", count: 1 },
    { position: "C", count: 2 },
    { position: "Util", count: 3 },
    { position: "BN", count: 4 },
    { position: "IL", count: 3 },
  ],
  categories: ["FG%", "FT%", "3PM", "PTS", "REB", "AST", "STL", "BLK", "TO"],
  maxWeeklyAdds: 4,
  tradeEndDate: "2027-03-04",
  /** Sun Oct 18 2026, 7:00am China Standard Time. */
  draftTime: new Date("2026-10-18T07:00:00+08:00"),
  draftPickSeconds: 60,
};

/** The bracket the draft brain and the backtest both play. */
export const PLAYOFFS = {
  teams: OUR_LEAGUE.playoffTeams,
  regularWeeks: OUR_LEAGUE.regularSeasonWeeks,
  rounds: OUR_LEAGUE.playoffRounds,
};
