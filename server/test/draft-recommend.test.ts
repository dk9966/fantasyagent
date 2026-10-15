import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBoard } from "../src/draft/board.ts";
import { EMPTY_LINE, type StatLine } from "../src/draft/categories.ts";
import { openStartingSlots, recommend, survivalAt, TIE_MARGIN } from "../src/draft/recommend.ts";
import type { Projected } from "../src/projections/blend.ts";

function projected(key: string, adp: number | null, positions: string[], stats: Partial<StatLine>, gp = 70): Projected {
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

describe("buildBoard market ceiling", () => {
  const cats = ["PTS", "REB", "AST"];
  const line = (n: number) => ({ PTS: 4 * n, REB: 2 * n, AST: n });
  const board = (sleeperAdp: number | null) =>
    buildBoard({
      projected: [
        ...[5, 4, 3, 2, 1].map((n, i) => projected(`p${n}`, i + 1, ["PG"], line(n))),
        projected("sleeper", sleeperAdp, ["PG"], line(6)),
      ],
      categoryNames: cats,
      numTeams: 1,
      rosterSize: 6,
    });
  const value = (p: { season: Record<string, number> }) => cats.reduce((t, c) => t + p.season[c]!, 0);

  it("lowers expected games until a player is worth no more than his market slot", () => {
    const players = board(6).players;
    const sleeper = players.find((p) => p.playerKey === "sleeper")!;
    const last = players.find((p) => p.playerKey === "p1")!;
    assert.ok(sleeper.availability < 70 / 82);
    assert.ok(Math.abs(value(sleeper) - value(last)) < 1e-9);
    assert.equal(last.availability, 70 / 82);
  });

  it("leaves players the market prices at or above our value alone", () => {
    for (const p of board(6).players.filter((p) => p.playerKey !== "sleeper")) assert.equal(p.availability, 70 / 82);
  });

  it("leaves players without a market price alone", () => {
    const sleeper = board(null).players.find((p) => p.playerKey === "sleeper")!;
    assert.equal(sleeper.availability, 70 / 82);
  });
});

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

  // Two teams, three rounds: slot 1 picks 1, 4, 5 and slot 2 picks 2, 3, 6.
  function run(overrides: Partial<Parameters<typeof recommend>[0]> = {}) {
    return recommend({
      board,
      picks: [],
      ourPlayerKeys: new Set(),
      rosterPositions,
      numTeams: 2,
      rosterSize: 3,
      currentPick: 1,
      round: 1,
      remainingPicks: [1, 4, 5],
      committedBuild: null,
      ...overrides,
    });
  }

  it("skips taken players and ranks by projected win rate", () => {
    const rec = run({ picks: [{ pick: 1, playerKey: "star" }], currentPick: 2, remainingPicks: [2, 3, 6] });
    assert.ok(rec.candidates.every((c) => c.player.playerKey !== "star"));
    assert.equal(rec.ourNextPick, 3);
    assert.ok(rec.builds[0]!.fit >= rec.builds[1]!.fit);
    const best = Math.max(...rec.candidates.map((c) => c.score));
    assert.ok(best - rec.candidates[0]!.score <= TIE_MARGIN);
    assert.ok(rec.candidates.every((c) => c.winRate >= 0 && c.winRate <= 1));
  });

  it("projects every rival and the categories we lead them in", () => {
    const rec = run({ picks: [{ pick: 1, playerKey: "star" }, { pick: 2, playerKey: "guard" }], currentPick: 3, remainingPicks: [4, 5] });
    assert.deepEqual(rec.field.rivals.map((r) => r.slot), [2]);
    const rival = rec.field.rivals[0]!;
    assert.equal(rival.players, 1);
    assert.ok(rival.winProb > 0 && rival.winProb < 1);
    assert.ok(rival.ahead.every((c) => !rival.behind.includes(c)));
    assert.equal(rec.field.buildId, rec.builds.find((b) => b.build.id === rec.field.buildId)?.build.id);
  });

  it("ranks an out-for-season player below the healthy board", () => {
    const rec = run({ limit: Number.POSITIVE_INFINITY });
    const hurt = rec.candidates.find((c) => c.player.playerKey === "hurt")!;
    assert.ok(hurt.winRate < rec.candidates[0]!.winRate);
    assert.ok(hurt.reasons.some((r) => /IL stash/.test(r)));
  });

  it("breaks near-ties toward the player less likely to survive", () => {
    const rec = run();
    const [first, second] = rec.candidates;
    if (first && second && first.score - second.score <= TIE_MARGIN) {
      assert.ok(first.survivalNext <= second.survivalNext);
    }
    assert.ok(rec.candidates[0]!.reasons.some((r) => /pick 4/.test(r)));
  });

  it("drops players who fill no open slot when every pick is needed", () => {
    const rec = run({
      picks: [
        { pick: 1, playerKey: "star" },
        { pick: 2, playerKey: "late" },
        { pick: 3, playerKey: "hurt" },
        { pick: 4, playerKey: "guard" },
      ],
      ourPlayerKeys: new Set(["star", "guard"]),
      rosterPositions: [
        { position: "PG", count: 1 },
        { position: "C", count: 1 },
        { position: "SF", count: 1 },
      ],
      currentPick: 5,
      round: 3,
      remainingPicks: [5],
    });
    const mid = rec.candidates.find((c) => c.player.playerKey === "mid")!;
    const brick = rec.candidates.find((c) => c.player.playerKey === "brick")!;
    assert.deepEqual(rec.openSlots, ["SF"]);
    assert.ok(mid.fillsOpenSlot && !brick.fillsOpenSlot);
    assert.ok(brick.score < brick.winRate);
    assert.equal(rec.candidates[0]?.player.playerKey, "mid");
  });

  it("commits weights to a chosen build", () => {
    const rec = run({ committedBuild: "punt:FT%" });
    assert.equal(rec.weights.find((x) => x.buildId === "punt:FT%")?.weight, 1);
    assert.equal(rec.field.buildId, "punt:FT%");
    const balanced = run({ committedBuild: "balanced" });
    const valueOf = (r: typeof rec, key: string) => r.candidates.find((c) => c.player.playerKey === key)!.valueByBuild[0]!.value;
    assert.ok(valueOf(rec, "brick") > valueOf(balanced, "brick"), "the poor FT shooter gains once FT% is punted");
    assert.ok(valueOf(rec, "guard") < valueOf(balanced, "guard"), "the good FT shooter loses his edge");
    const brick = rec.candidates.find((c) => c.player.playerKey === "brick")!;
    assert.ok(brick.reasons.some((r) => /FT% weakness is free/.test(r)));
  });
});
