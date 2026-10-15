import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATEGORIES, EMPTY_LINE, G_FRACTION, leagueCategories, type StatLine } from "../src/draft/categories.ts";
import { availabilityFactor, buildPool, categoryScores, seasonScores, valueUnder } from "../src/draft/value.ts";
import { blendProjection, MAX_MINUTES_SHIFT, type ProjectionRow } from "../src/projections/blend.ts";

function line(partial: Partial<StatLine>): StatLine {
  return { ...EMPTY_LINE, ...partial };
}

const pool = buildPool([
  line({ PTS: 10, REB: 5, TO: 1, FTM: 2, FTA: 4, FGM: 4, FGA: 8 }),
  line({ PTS: 20, REB: 5, TO: 2, FTM: 4, FTA: 5, FGM: 8, FGA: 16 }),
  line({ PTS: 30, REB: 5, TO: 3, FTM: 9, FTA: 10, FGM: 12, FGA: 24 }),
]);

describe("leagueCategories", () => {
  it("maps Yahoo display names and drops non-scoring stats", () => {
    assert.deepEqual(leagueCategories(["GP", "FG%", "FT%", "3PTM", "PTS", "REB", "AST", "ST", "BLK", "TO", "MIN"]), [
      "FG%",
      "FT%",
      "3PM",
      "PTS",
      "REB",
      "AST",
      "STL",
      "BLK",
      "TO",
    ]);
  });
  it("falls back to all nine when nothing matches", () => {
    assert.deepEqual(leagueCategories([]), [...CATEGORIES]);
  });
});

describe("categoryScores", () => {
  it("z-scores counting stats and applies the G fraction", () => {
    const scores = categoryScores(line({ PTS: 30, REB: 5 }), pool);
    const std = Math.sqrt(((10 - 20) ** 2 + 0 + (30 - 20) ** 2) / 3);
    assert.ok(Math.abs(scores.PTS - ((30 - 20) / std) * G_FRACTION.PTS) < 1e-9);
    assert.equal(scores.REB, 0);
  });

  it("negates turnovers", () => {
    const low = categoryScores(line({ TO: 1 }), pool);
    const high = categoryScores(line({ TO: 3 }), pool);
    assert.ok(low.TO > 0);
    assert.ok(high.TO < 0);
  });

  it("weights percentages by volume", () => {
    // Same 50% FT rate, pool rate is 15/19 ~ 79%: more attempts must hurt more.
    const few = categoryScores(line({ FTM: 1, FTA: 2 }), pool);
    const many = categoryScores(line({ FTM: 5, FTA: 10 }), pool);
    assert.ok(few["FT%"] < 0);
    assert.ok(many["FT%"] < few["FT%"]);
  });
});

describe("valueUnder", () => {
  it("drops punted categories from the total", () => {
    const scores = categoryScores(line({ PTS: 30, TO: 3, FTM: 5, FTA: 10 }), pool);
    const all = valueUnder(scores, new Set(), pool.categories);
    const puntFtTo = valueUnder(scores, new Set(["FT%", "TO"]), pool.categories);
    assert.ok(puntFtTo > all, "a bad FT/TO player gains value once those are punted");
    assert.ok(Math.abs(puntFtTo - all - (-scores["FT%"] - scores.TO)) < 1e-9);
  });
});

describe("availabilityFactor", () => {
  it("is the share of the 82-game schedule, capped at a full season", () => {
    assert.equal(availabilityFactor(0), 0);
    assert.equal(availabilityFactor(41), 0.5);
    assert.equal(availabilityFactor(82), 1);
    assert.equal(availabilityFactor(140), 1);
  });
});

describe("seasonScores", () => {
  const absent = categoryScores(EMPTY_LINE, pool);

  it("scores a missed game as an empty box line: below the pool in points, spared turnovers, neutral in percentages", () => {
    assert.ok(absent.PTS < 0);
    assert.ok(absent.TO > 0);
    assert.equal(Math.abs(absent["FT%"]), 0);
  });

  it("makes a star who plays half the games worth less than a durable average player", () => {
    const star = seasonScores(categoryScores(line({ PTS: 30, REB: 5, TO: 2, FTM: 6, FTA: 7, FGM: 10, FGA: 20 }), pool), 0.5, absent);
    const steady = seasonScores(categoryScores(line({ PTS: 20, REB: 5, TO: 2, FTM: 4, FTA: 5, FGM: 8, FGA: 16 }), pool), 1, absent);
    assert.ok(star.PTS < steady.PTS);
  });
});

describe("blendProjection", () => {
  const row: ProjectionRow = {
    playerKey: "466.p.1",
    name: "Test Player",
    team: "BOS",
    positions: ["PG"],
    espnId: "1",
    adp: 10,
    espnAdp: 12,
    yahooRank: 9,
    espnRank: 11,
    injuryStatus: "ACTIVE",
    projection: { perGame: line({ PTS: 20, MIN: 30 }), gp: 70 },
    lastSeason: { perGame: line({ PTS: 30, MIN: 34 }), gp: 60 },
  };

  it("blends 60/40 toward the projection", () => {
    const p = blendProjection(row);
    assert.ok(Math.abs(p.perGame.PTS - (20 * 0.6 + 30 * 0.4)) < 1e-9);
    assert.equal(p.gp, 70 * 0.6 + 60 * 0.4);
  });

  it("ignores a thin prior season for stats but lets it lower expected games", () => {
    const p = blendProjection({ ...row, lastSeason: { perGame: line({ PTS: 30 }), gp: 10 } });
    assert.equal(p.perGame.PTS, 20);
    assert.equal(p.gp, 70 * 0.6 + 10 * 0.4);
  });

  it("bounds the minutes shift and subtracts games out", () => {
    const p = blendProjection(row, { minutesShift: 0.5, gamesOut: 20 });
    assert.equal(p.applied.minutesShift, MAX_MINUTES_SHIFT);
    assert.ok(Math.abs(p.perGame.PTS - 24 * (1 + MAX_MINUTES_SHIFT)) < 1e-9);
    assert.equal(p.gp, 66 - 20);
  });

  it("zeroes games when out for the season", () => {
    assert.equal(blendProjection(row, { outForSeason: true }).gp, 0);
  });
});
