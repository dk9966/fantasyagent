import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBoard } from "../src/draft/board.ts";
import { BREAKOUT, flier, productionMultiple, replacementScores, streamingRounds } from "../src/draft/breakout.ts";
import { CATEGORIES, EMPTY_LINE, type StatLine } from "../src/draft/categories.ts";
import { recommend } from "../src/draft/recommend.ts";
import { categoryScores } from "../src/draft/value.ts";
import type { Projected } from "../src/projections/blend.ts";

function projected(key: string, adp: number, stats: Partial<StatLine>, minutes?: { now: number; last: number }): Projected {
  const perGame = { ...EMPTY_LINE, ...stats };
  return {
    playerKey: key,
    name: key,
    team: "BOS",
    positions: ["SF"],
    espnId: null,
    adp,
    espnAdp: null,
    yahooRank: null,
    espnRank: null,
    injuryStatus: null,
    projection: minutes ? { perGame: { ...perGame, MIN: minutes.now }, gp: 70 } : null,
    lastSeason: minutes ? { perGame: { ...perGame, MIN: minutes.last }, gp: 70 } : null,
    perGame,
    gp: 70,
    applied: { gamesOut: 0, minutesShift: 0, outForSeason: false },
  };
}

const total = (s: Record<string, number>) => CATEGORIES.reduce((sum, c) => sum + s[c]!, 0);
const line = (pts: number): Partial<StatLine> => ({ PTS: pts, REB: pts / 3, AST: pts / 5, "3PM": 1, STL: 0.8, BLK: 0.5, TO: 1, FGM: pts / 2.2, FGA: pts / 1.1, FTM: 1.5, FTA: 2 });

describe("productionMultiple", () => {
  it("favors young players whose minutes are growing", () => {
    const young = productionMultiple({ age: 21, minutesJump: 6 });
    const old = productionMultiple({ age: 32, minutesJump: -4 });
    assert.ok(young > BREAKOUT.base && old < BREAKOUT.base);
    assert.equal(productionMultiple({ age: null, minutesJump: null }), BREAKOUT.base);
  });
});

describe("streamingRounds", () => {
  it("only counts bench picks", () => {
    assert.equal(streamingRounds(15, 11, 3), 3);
    assert.equal(streamingRounds(12, 11, 3), 1);
    assert.equal(streamingRounds(3, 10, 3), 0);
  });
});

describe("flier", () => {
  const players = [
    projected("a", 1, line(30)),
    projected("b", 2, line(24)),
    projected("c", 3, line(18)),
    projected("d", 4, line(12)),
    projected("e", 5, line(8)),
    projected("f", 6, line(6)),
  ];
  const board = buildBoard({ projected: players, categoryNames: [], numTeams: 2, rosterSize: 2 });
  const absent = categoryScores(EMPTY_LINE, board.pool);
  const wire = replacementScores(board.players, board.categories, 4, 2);

  it("keeps a clear starter and leaves his value near his own", () => {
    const star = board.players.find((p) => p.playerKey === "a")!;
    const fringe = board.players.find((p) => p.playerKey === "e")!;
    const f = flier(star, absent, wire, board.categories);
    assert.ok(f.keepOdds > 0.7 && f.keepOdds > flier(fringe, absent, wire, board.categories).keepOdds);
    assert.ok(Math.abs(total(f.season) - total(star.season)) < 0.25 * Math.abs(total(star.season) - total(absent)));
  });

  it("is worth at least the recovered wire for a fringe player, and more when he is young", () => {
    const fringe = board.players.find((p) => p.playerKey === "e")!;
    const young = flier({ ...fringe, age: 21, minutesJump: 6 }, absent, wire, board.categories);
    const old = flier({ ...fringe, age: 33, minutesJump: -4 }, absent, wire, board.categories);
    assert.ok(young.keepOdds > old.keepOdds);
    assert.ok(total(young.season) > total(old.season));
  });
});

describe("recommend in streaming rounds", () => {
  // Two teams, two rounds, one starting slot and one bench spot: round 2 is a streaming spot.
  const players = [
    projected("star", 1, line(28)),
    projected("two", 2, line(24)),
    projected("three", 3, line(20)),
    projected("vet", 4, line(12), { now: 24, last: 28 }),
    projected("kid", 5, line(12), { now: 26, last: 20 }),
    projected("filler", 6, line(6)),
  ];
  const ages = new Map([
    ["vet", 33],
    ["kid", 21],
  ]);
  const board = buildBoard({ projected: players, categoryNames: [], numTeams: 2, rosterSize: 2, ages });
  const base = {
    board,
    rosterPositions: [
      { position: "Util", count: 1 },
      { position: "BN", count: 1 },
    ],
    numTeams: 2,
    rosterSize: 2,
    scoring: "categories" as const,
    streamingRounds: 3,
  };

  it("prefers the young riser over the veteran with the same line, and says why", () => {
    const rec = recommend({
      ...base,
      picks: [
        { pick: 1, playerKey: "star" },
        { pick: 2, playerKey: "two" },
        { pick: 3, playerKey: "three" },
      ],
      ourPlayerKeys: new Set(["star"]),
      currentPick: 4,
      round: 2,
      remainingPicks: [4],
    });
    const rank = (key: string) => rec.candidates.findIndex((c) => c.player.playerKey === key);
    assert.ok(rank("kid") < rank("vet"));
    const kid = rec.candidates[rank("kid")]!;
    assert.ok(kid.keepOdds != null && kid.keepOdds > rec.candidates[rank("vet")]!.keepOdds!);
    assert.ok(kid.reasons.some((r) => r.startsWith("Late flier") && r.includes("age 21") && r.includes("minutes up 6")));
  });

  it("leaves earlier rounds on projection", () => {
    const rec = recommend({ ...base, picks: [], ourPlayerKeys: new Set(), currentPick: 1, round: 1, remainingPicks: [1, 4] });
    assert.ok(rec.candidates.every((c) => c.keepOdds == null));
  });
});
