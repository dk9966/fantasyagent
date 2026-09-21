import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBoard } from "../src/draft/board.ts";
import { EMPTY_LINE, type StatLine } from "../src/draft/categories.ts";
import { openStartingSlots, recommend, survivalAt, TIE_MARGIN } from "../src/draft/recommend.ts";
import type { Projected } from "../src/projections/blend.ts";

function projected(key: string, adp: number, positions: string[], stats: Partial<StatLine>, gp = 70): Projected {
  return {
    playerKey: key,
    name: key,
    team: "BOS",
    positions,
    espnId: null,
    adp,
    espnAdp: null,
    yahooRank: null,
    espnRank: null,
    injuryStatus: null,
    projection: null,
    lastSeason: null,
    perGame: { ...EMPTY_LINE, ...stats },
    gp,
    applied: { gamesOut: 0, minutesShift: 0, outForSeason: false },
  };
}

const rosterPositions = [
  { position: "PG", count: 1 },
  { position: "SG", count: 1 },
  { position: "G", count: 1 },
  { position: "SF", count: 1 },
  { position: "PF", count: 1 },
  { position: "F", count: 1 },
  { position: "C", count: 2 },
  { position: "Util", count: 2 },
  { position: "BN", count: 3 },
];

describe("survivalAt", () => {
  it("is near certain for players drafted well after the pick and low for stars", () => {
    assert.ok(survivalAt(60, 20, 2) > 0.95);
    assert.ok(survivalAt(5, 20, 2) < 0.05);
    assert.ok(Math.abs(survivalAt(20, 20, 2) - 0.5) < 1e-9);
    assert.equal(survivalAt(null, 20, 2), 0.95);
  });
});

describe("openStartingSlots", () => {
  it("reports slots the roster cannot fill", () => {
    const open = openStartingSlots(rosterPositions, [{ positions: ["PG"] }, { positions: ["C"] }]);
    assert.ok(open.includes("SG"));
    assert.ok(open.includes("C"));
    assert.equal(open.filter((s) => s === "C").length, 1);
    assert.ok(!open.includes("PG"));
  });
});

describe("recommend", () => {
  const players = [
    projected("star", 1, ["C"], { PTS: 28, REB: 12, BLK: 2, FGM: 11, FGA: 20, FTM: 5, FTA: 6 }),
    projected("guard", 2, ["PG"], { PTS: 25, AST: 9, "3PM": 3, FGM: 9, FGA: 20, FTM: 6, FTA: 7 }),
    projected("brick", 8, ["PF"], { PTS: 24, REB: 11, BLK: 1.5, FGM: 10, FGA: 17, FTM: 4, FTA: 8 }),
    projected("mid", 20, ["SF"], { PTS: 16, REB: 5, AST: 3, "3PM": 2, FGM: 6, FGA: 13, FTM: 3, FTA: 4 }),
    projected("late", 60, ["SG"], { PTS: 10, "3PM": 2, FGM: 4, FGA: 9, FTM: 1, FTA: 1 }),
    projected("hurt", 70, ["C"], { PTS: 20, REB: 10 }, 0),
  ];
  const board = buildBoard({ projected: players, categoryNames: [], numTeams: 2, rosterSize: 3 });

  it("skips taken players and ranks by blended value", () => {
    const rec = recommend({
      board,
      taken: new Set(["star"]),
      ourPlayerKeys: new Set(),
      rosterPositions,
      currentPick: 2,
      round: 1,
      remainingPicks: [2, 3],
      committedBuild: null,
    });
    assert.ok(rec.candidates.every((c) => c.player.playerKey !== "star"));
    assert.equal(rec.candidates[0]?.player.playerKey, "guard");
    assert.equal(rec.ourNextPick, 3);
    assert.ok(rec.builds[0]!.fit >= rec.builds[1]!.fit);
  });

  it("gives an out-for-season player no value", () => {
    const rec = recommend({
      board,
      taken: new Set(),
      ourPlayerKeys: new Set(),
      rosterPositions,
      currentPick: 1,
      round: 1,
      remainingPicks: [1],
      committedBuild: null,
    });
    const hurt = rec.candidates.find((c) => c.player.playerKey === "hurt");
    assert.equal(hurt?.blended, 0);
    assert.ok(hurt?.reasons.some((r) => /IL stash/.test(r)));
  });

  it("breaks near-ties toward the player less likely to survive", () => {
    const rec = recommend({
      board,
      taken: new Set(),
      ourPlayerKeys: new Set(),
      rosterPositions,
      currentPick: 1,
      round: 1,
      remainingPicks: [1, 4],
      committedBuild: null,
    });
    const [first, second] = rec.candidates;
    if (first && second && first.score - second.score <= TIE_MARGIN) {
      assert.ok(first.survivalNext <= second.survivalNext);
    }
    assert.ok(rec.candidates[0]!.reasons.some((r) => /pick 4/.test(r)));
  });

  it("penalises players who fill no open slot when picks are running out", () => {
    const rec = recommend({
      board,
      taken: new Set(["star", "guard", "brick", "late"]),
      ourPlayerKeys: new Set(["star", "guard", "brick"]),
      rosterPositions: [
        { position: "PG", count: 1 },
        { position: "PF", count: 1 },
        { position: "C", count: 1 },
        { position: "SF", count: 1 },
      ],
      currentPick: 7,
      round: 4,
      remainingPicks: [7],
      committedBuild: null,
    });
    const mid = rec.candidates.find((c) => c.player.playerKey === "mid");
    const hurt = rec.candidates.find((c) => c.player.playerKey === "hurt");
    assert.ok(mid?.fillsOpenSlot);
    assert.equal(hurt?.fillsOpenSlot, false);
    assert.ok(hurt!.score < hurt!.blended);
    assert.deepEqual(rec.openSlots, ["SF"]);
  });

  it("commits weights to a chosen build", () => {
    const rec = recommend({
      board,
      taken: new Set(),
      ourPlayerKeys: new Set(),
      rosterPositions,
      currentPick: 1,
      round: 1,
      remainingPicks: [1],
      committedBuild: "punt:FT%",
    });
    const w = rec.weights.find((x) => x.buildId === "punt:FT%");
    assert.equal(w?.weight, 1);
    const balanced = recommend({
      board,
      taken: new Set(),
      ourPlayerKeys: new Set(),
      rosterPositions,
      currentPick: 1,
      round: 1,
      remainingPicks: [1],
      committedBuild: "balanced",
    });
    const blendedOf = (r: typeof rec, key: string) => r.candidates.find((c) => c.player.playerKey === key)!.blended;
    assert.ok(blendedOf(rec, "brick") > blendedOf(balanced, "brick"), "the poor FT shooter gains once FT% is punted");
    assert.ok(blendedOf(rec, "guard") < blendedOf(balanced, "guard"), "the good FT shooter loses his edge");
    const brick = rec.candidates.find((c) => c.player.playerKey === "brick")!;
    assert.ok(brick.reasons.some((r) => /FT% weakness is free/.test(r)));
  });
});
