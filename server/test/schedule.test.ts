import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nbaSeasonYear, nextTip, parseSeasonSchedule } from "../src/nba/schedule.ts";

const tip = Date.parse("2026-10-20T19:00:00Z");
const later = Date.parse("2026-10-21T23:30:00Z");

function payload() {
  return {
    settings: {
      proTeams: [
        {
          id: 2,
          abbrev: "BOS",
          proGamesByScoringPeriod: {
            "1": [
              { id: 1, date: tip, homeProTeamId: 8, awayProTeamId: 2, startTimeTBD: false },
              { id: 2, date: later, homeProTeamId: 2, awayProTeamId: 18, startTimeTBD: true },
            ],
          },
        },
        {
          id: 8,
          abbrev: "DET",
          proGamesByScoringPeriod: {
            "1": [{ id: 1, date: tip, homeProTeamId: 8, awayProTeamId: 2, startTimeTBD: false }],
          },
        },
        {
          id: 18,
          abbrev: "NY",
          proGamesByScoringPeriod: {
            "2": [{ id: 3, date: later, homeProTeamId: 18, awayProTeamId: 20, startTimeTBD: false }],
          },
        },
        { id: 20, abbrev: "PHI", proGamesByScoringPeriod: {} },
        { id: 0, abbrev: "FA", proGamesByScoringPeriod: {} },
      ],
    },
  };
}

describe("parseSeasonSchedule", () => {
  it("keeps one row per game, in tip order, and skips a tip that is still TBD", () => {
    const games = parseSeasonSchedule(payload());
    assert.deepEqual(
      games.map((g) => [g.id, g.away, g.home, g.startsAt]),
      [
        ["1", "BOS", "DET", new Date(tip).toISOString()],
        ["3", "PHI", "NY", new Date(later).toISOString()],
      ],
    );
  });
});

describe("nextTip", () => {
  const games = parseSeasonSchedule(payload());

  it("returns the earliest tip still ahead", () => {
    assert.equal(nextTip(games, tip - 60_000), tip);
    assert.equal(nextTip(games, tip), later);
    assert.equal(nextTip(games, later), null);
  });
});

describe("nbaSeasonYear", () => {
  it("uses the year the season ends", () => {
    assert.equal(nbaSeasonYear(new Date("2026-10-19T16:00:00Z")), 2027);
    assert.equal(nbaSeasonYear(new Date("2026-09-15T16:00:00Z")), 2027);
    assert.equal(nbaSeasonYear(new Date("2027-06-15T16:00:00Z")), 2027);
    assert.equal(nbaSeasonYear(new Date("2027-08-15T16:00:00Z")), 2027);
  });
});
