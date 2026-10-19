import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Board, BoardPlayer } from "../src/draft/board.ts";
import { CATEGORIES, EMPTY_LINE, type Category } from "../src/draft/categories.ts";
import { expectedPick, inferLeans, openRoom, outlook, playOut, rankTilt, type Seats } from "../src/draft/field.ts";
import { categorySpread, leverage, matchup, normalCdf, scoringOf, teamTotals } from "../src/draft/matchup.ts";
import type { CategoryScores } from "../src/draft/value.ts";

const cats: Category[] = [...CATEGORIES];
const zero = Object.fromEntries(cats.map((c) => [c, 0])) as CategoryScores;

function scores(partial: Partial<CategoryScores>): CategoryScores {
  return { ...zero, ...partial };
}

const week = { categories: cats, rosterSize: 13, scoring: "week" as const };

function player(key: string, adp: number, s: Partial<CategoryScores>, gp = 70): BoardPlayer {
  return {
    playerKey: key,
    name: key,
    team: "BOS",
    positions: ["C"],
    adp,
    yahooRank: null,
    espnRank: null,
    injuryStatus: null,
    gp,
    line: EMPTY_LINE,
    scores: scores(s),
    availability: gp > 0 ? 1 : 0,
    season: gp > 0 ? scores(s) : zero,
  };
}

function boardOf(players: BoardPlayer[]): Board {
  return { categories: cats, pool: { categories: cats, size: 0, counting: {}, percent: {} }, players };
}

describe("normalCdf", () => {
  it("matches known values", () => {
    assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-7);
    assert.ok(Math.abs(normalCdf(1.96) - 0.975) < 1e-3);
    assert.ok(Math.abs(normalCdf(-1) - 0.1587) < 1e-3);
  });
});

describe("categorySpread", () => {
  it("is wider for volatile categories and grows with roster size", () => {
    assert.ok(categorySpread("STL", 13) > categorySpread("AST", 13), "steals swing more week to week than assists");
    assert.ok(categorySpread("PTS", 13) > categorySpread("PTS", 10));
  });
});

describe("matchup", () => {
  it("is a coin flip between equal teams", () => {
    const m = matchup(zero, zero, week);
    assert.ok(Math.abs(m.winProb - 0.5) < 1e-6);
    assert.ok(Math.abs(m.expectedCats - 4.5) < 1e-6);
  });

  it("needs a majority: five dominant categories win a 9-cat week, four do not", () => {
    const five = scores({ PTS: 50, REB: 50, AST: 50, STL: 50, BLK: 50 });
    const four = scores({ PTS: 50, REB: 50, AST: 50, STL: 50, "3PM": -50, "FG%": -50, "FT%": -50, BLK: -50, TO: -50 });
    assert.ok(matchup(five, zero, week).winProb > 0.95);
    assert.ok(matchup(four, zero, week).winProb < 0.01);
  });

  it("counts a 4-4 split as half a win in 8-cat leagues", () => {
    const eight = cats.filter((c) => c !== "TO");
    const split = scores({ PTS: 50, REB: 50, AST: 50, STL: 50, BLK: -50, "3PM": -50, "FG%": -50, "FT%": -50 });
    assert.ok(Math.abs(matchup(split, zero, { ...week, categories: eight }).winProb - 0.5) < 1e-6);
  });

  it("counts every category under each-category scoring", () => {
    const five = scores({ PTS: 50, REB: 50, AST: 50, STL: 50, BLK: 50 });
    const m = matchup(five, zero, { ...week, scoring: "categories" });
    assert.ok(Math.abs(m.winPct - m.expectedCats / 9) < 1e-12);
    assert.ok(m.winPct > 0.7 && m.winPct < 0.8, "five sure wins and four coin flips is about 7 of 9");
    assert.equal(matchup(five, zero, week).winPct, matchup(five, zero, week).winProb);
  });

  it("totals a roster from season scores, so missed games count against it", () => {
    const fragile = { ...player("b", 2, { PTS: 2 }), availability: 0.5, season: scores({ PTS: 0.5 }) };
    const totals = teamTotals([player("a", 1, { PTS: 2 }), fragile]);
    assert.equal(totals.PTS, 2.5);
  });
});

describe("scoring", () => {
  it("reads Yahoo's one-win type and defaults to each-category", () => {
    assert.equal(scoringOf("headone"), "week");
    assert.equal(scoringOf("head"), "categories");
  });

  it("magnifies an even edge by the slope of the majority rule under one-win", () => {
    assert.equal(leverage("categories", 9), 1);
    assert.ok(Math.abs(leverage("week", 9) - (9 * 70) / 256) < 1e-12);
    assert.ok(Math.abs(leverage("week", 8) - (8 * 35) / 128) < 1e-12);
    const edge = scores(Object.fromEntries(cats.map((c) => [c, 0.01])));
    const lift = matchup(edge, zero, week).winProb - 0.5;
    const perCat = matchup(edge, zero, { ...week, scoring: "categories" }).winPct - 0.5;
    assert.ok(Math.abs(lift / perCat - leverage("week", 9)) < 0.01);
  });
});

describe("inferLeans", () => {
  it("reads a team's clearly weakest category as a punt once it has enough players", () => {
    const bigs = [1, 2, 3].map((i) => player(`big${i}`, i, { REB: 1, BLK: 1, AST: 0.5, "FT%": -2 }));
    const guards = [4, 5, 6].map((i) => player(`g${i}`, i, { AST: 1, "FT%": 1 }));
    const mixed = [7, 8, 9].map((i) => player(`m${i}`, i, { REB: 0.5, AST: 0.5 }));
    const seats: Seats = new Map([
      [1, bigs],
      [2, guards],
      [3, mixed],
      [4, mixed.slice(0, 2)],
    ]);
    const leans = inferLeans(seats, cats);
    assert.deepEqual([...leans.get(1)!], ["FT%"]);
    assert.ok(!leans.get(2)!.has("FT%"));
    assert.equal(leans.get(4)!.size, 0, "two players is too early to call");
  });
});

describe("rankTilt", () => {
  const ranked = (key: string, adp: number, yahooRank: number) => ({ ...player(key, adp, {}), yahooRank });
  const players = Array.from({ length: 24 }, (_, i) => ranked(`p${i}`, i + 1, i % 2 ? i - 2 : i + 4));
  const board = boardOf(players);
  const at = (pick: (p: BoardPlayer) => number) => players.map((p) => ({ pick: pick(p), player: p }));

  it("stays on ADP with no evidence, and when the room drafts to ADP", () => {
    assert.equal(rankTilt([], board, 24), 0);
    assert.equal(rankTilt(at((p) => p.adp!), board, 24), 0);
  });

  it("moves toward Yahoo's rank as rank-following picks pile up", () => {
    const few = rankTilt(at((p) => p.yahooRank!).slice(0, 6), board, 24);
    const many = rankTilt(at((p) => p.yahooRank!), board, 24);
    assert.ok(few > 0 && few < many && many < 1);
    assert.ok(many > 0.4, "a full room of rank-following picks outweighs a two-round prior");
  });

  it("places players between ADP and rank by the tilt", () => {
    const p = ranked("x", 10, 20);
    assert.equal(expectedPick(p, 0), 10);
    assert.equal(expectedPick(p, 0.5), 15);
    assert.equal(expectedPick({ ...p, adp: null }, 0.5), 20);
  });
});

describe("playOut", () => {
  const players = [
    player("a", 1, { PTS: 1 }),
    player("b", 2, { AST: 1 }),
    player("c", 3, { REB: 1 }),
    player("d", 4, { BLK: 1 }),
    player("out", 5, { PTS: 5 }, 0),
  ];
  const board = boardOf(players);
  const room = openRoom({ board, picks: [], ourPlayerKeys: new Set(), ourSlot: 2, remainingPicks: [2, 3], numTeams: 2, rosterSize: 2, fromPick: 1, scoring: "categories" });

  it("has the room draft healthy players in ADP order and us by our own order", () => {
    const { seats, picks } = playOut(room, [players[3]!, players[2]!]);
    assert.deepEqual(seats.get(1)!.map((p) => p.playerKey), ["a", "b"]);
    assert.deepEqual(seats.get(2)!.map((p) => p.playerKey), ["d", "c"]);
    assert.deepEqual(picks.map((p) => p.pick), [1, 2, 3, 4]);
  });

  it("holds a forced player for our next pick so the room cannot take him", () => {
    const { seats } = playOut(room, [players[3]!], players[0]!);
    assert.deepEqual(seats.get(2)!.map((p) => p.playerKey), ["a", "d"]);
    assert.ok(!seats.get(1)!.some((p) => p.playerKey === "a"));
  });

  it("lets a leaning team take the best fit near the top of ADP", () => {
    const bigs = [player("big1", 10, { REB: 1, BLK: 1, "FT%": -3 }), player("big2", 11, { REB: 1, BLK: 1, "FT%": -3 }), player("big3", 12, { REB: 1, BLK: 1, "FT%": -3 })];
    const guards = [player("g1", 13, { AST: 1, "FT%": 1 }), player("g2", 14, { AST: 1, "FT%": 1 }), player("g3", 15, { AST: 1, "FT%": 1 })];
    const shooter = player("shooter", 20, { "FT%": 3, PTS: 1 });
    const brick = player("brick", 21, { REB: 2, BLK: 2, "FT%": -3 });
    const leaning = openRoom({
      board: boardOf([...bigs, ...guards, shooter, brick]),
      picks: [
        { pick: 1, playerKey: "big1" },
        { pick: 2, playerKey: "g1" },
        { pick: 3, playerKey: "g2" },
        { pick: 4, playerKey: "big2" },
        { pick: 5, playerKey: "big3" },
        { pick: 6, playerKey: "g3" },
      ],
      ourPlayerKeys: new Set(["g1", "g2", "g3"]),
      ourSlot: 2,
      remainingPicks: [7],
      numTeams: 2,
      rosterSize: 4,
      fromPick: 7,
      scoring: "categories",
    });
    assert.ok(leaning.leans.get(1)!.has("FT%"));
    // We pass at pick 7, so slot 1 picks 8th with the shooter still ahead of the brick on ADP.
    const { seats } = playOut(leaning, []);
    assert.equal(seats.get(1)!.at(-1)?.playerKey, "brick", "the punt FT% team passes the shooter for the big");
  });

  it("scores our final roster against every rival", () => {
    const result = outlook(room, playOut(room, [players[3]!, players[2]!]).seats);
    assert.deepEqual(result.rivals.map((r) => r.slot), [1]);
    assert.ok(result.winRate > 0 && result.winRate < 1);
    assert.ok(Math.abs((result.edge.BLK ?? 0) - result.rivals[0]!.matchup.categories.BLK!) < 1e-12);
  });
});
