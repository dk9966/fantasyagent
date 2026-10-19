import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Board, BoardPlayer } from "../src/draft/board.ts";
import { CATEGORIES, EMPTY_LINE, type Category } from "../src/draft/categories.ts";
import { openRoom } from "../src/draft/field.ts";
import { nextPickForSlot, orderFromPicks, pickNumber, picksForSlot, slotFromPicks, slotOfPick } from "../src/draft/order.ts";
import { buildFit, buildWeights, candidateBuilds, preferenceOrder, rosterScore, temperature, type BuildFit } from "../src/draft/punt.ts";
import type { CategoryScores } from "../src/draft/value.ts";

function scores(partial: Partial<CategoryScores>): CategoryScores {
  return { ...(Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as CategoryScores), ...partial };
}

function player(key: string, adp: number | null, s: Partial<CategoryScores>, gp = 70): BoardPlayer {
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

const cats: Category[] = [...CATEGORIES];

describe("candidateBuilds", () => {
  it("offers balanced, singles, and combos the league allows", () => {
    const builds = candidateBuilds(cats);
    assert.equal(builds[0]?.id, "balanced");
    assert.equal(builds.length, 1 + 9 + 8);
    const eightCat = candidateBuilds(cats.filter((c) => c !== "TO"));
    assert.ok(eightCat.every((b) => !b.punt.includes("TO")));
  });
});

describe("buildFit", () => {
  // Two teams, two rounds; we pick 1 and 4. The room drafts by ADP.
  const board: Board = {
    categories: cats,
    pool: { categories: cats, size: 0, counting: {}, percent: {} },
    players: [
      player("balanced", 1, { PTS: 1, REB: 1, AST: 1 }),
      player("brick", 2, { PTS: 2, REB: 2, BLK: 2, "FG%": 1, "FT%": -4 }),
      player("guard", 3, { "3PM": 1, AST: 1 }),
      player("big", 4, { REB: 2, BLK: 2, "FG%": 1, "FT%": -4 }),
    ],
  };
  const room = openRoom({ board, picks: [], ourPlayerKeys: new Set(), ourSlot: 1, remainingPicks: [1, 4], numTeams: 2, rosterSize: 2, fromPick: 1, scoring: "categories" });
  const fitOf = (punt: Category[]) => {
    const build = { id: punt.join("+") || "balanced", punt };
    return buildFit(build, room, preferenceOrder(board.players, build, cats), board.players);
  };

  it("scores a build by our weekly win rate once the room is played out", () => {
    const balanced = fitOf([]);
    assert.ok(balanced.fit > 0 && balanced.fit < 1);
  });

  it("prefers the punt that wins more matchups, with no set penalty", () => {
    assert.ok(fitOf(["FT%"]).fit > fitOf([]).fit, "conceding FT% for two bigs beats the market's mix");
  });

  it("lists anchors whose value rises under the punt", () => {
    assert.deepEqual(fitOf(["FT%"]).anchors.map((a) => a.playerKey), ["brick", "big"]);
  });
});

describe("rosterScore", () => {
  const hole = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => player(`r${i}`, i, { "FG%": -1, PTS: 1 }));
  const helper = player("helper", 20, { "FG%": 1.2 });
  const scorer = player("scorer", 21, { "FG%": -0.4, PTS: 2 });

  it("patches the worst kept category with a late pick", () => {
    assert.ok(rosterScore(helper, hole, new Set(), cats, 15) > rosterScore(scorer, hole, new Set(), cats, 15));
  });

  it("does not reach for that category early", () => {
    assert.ok(rosterScore(scorer, hole.slice(0, 4), new Set(), cats, 15) > rosterScore(helper, hole.slice(0, 4), new Set(), cats, 15));
  });

  it("leaves a punted category alone", () => {
    const punt = new Set<Category>(["FG%"]);
    assert.ok(rosterScore(scorer, hole, punt, cats, 15) > rosterScore(helper, hole, punt, cats, 15));
  });
});

describe("buildWeights", () => {
  const fits: BuildFit[] = [
    { build: { id: "a", punt: [] }, fit: 0.6, anchors: [] },
    { build: { id: "b", punt: ["TO"] }, fit: 0.55, anchors: [] },
  ];

  it("hedges early and commits late", () => {
    const early = buildWeights(fits, 1, 1);
    const late = buildWeights(fits, 10, 1);
    assert.ok(temperature(1) > temperature(10));
    assert.ok(early.get("a")! < late.get("a")!);
    assert.ok(late.get("a")! > 0.99);
    assert.ok(Math.abs(early.get("a")! + early.get("b")! - 1) < 1e-9);
  });

  it("hedges more when one-win scoring magnifies small category edges", () => {
    assert.ok(buildWeights(fits, 1, 2.46).get("a")! < buildWeights(fits, 1, 1).get("a")!);
  });
});

describe("snake order", () => {
  it("computes pick numbers in a 12-team snake", () => {
    assert.equal(pickNumber(1, 1, 12), 1);
    assert.equal(pickNumber(2, 1, 12), 24);
    assert.equal(pickNumber(2, 12, 12), 13);
    assert.equal(pickNumber(3, 5, 12), 29);
    assert.deepEqual(picksForSlot(12, 12, 3), [12, 13, 36]);
  });

  it("inverts pick to slot", () => {
    for (let pick = 1; pick <= 36; pick += 1) {
      const slot = slotOfPick(pick, 12);
      const round = Math.ceil(pick / 12);
      assert.equal(pickNumber(round, slot, 12), pick);
    }
  });

  it("finds our next pick after the current one", () => {
    assert.equal(nextPickForSlot(5, 12, 13, 0), 5);
    assert.equal(nextPickForSlot(5, 12, 13, 5), 20);
    assert.equal(nextPickForSlot(5, 12, 13, 200), null);
  });

  it("learns the order from round one and our slot from any pick", () => {
    const picks = Array.from({ length: 12 }, (_, i) => ({ pick: i + 1, teamKey: `t${i + 1}` }));
    assert.deepEqual(orderFromPicks(picks, 12)?.slice(0, 2), ["t1", "t2"]);
    assert.equal(orderFromPicks(picks.slice(0, 5), 12), null);
    assert.equal(slotFromPicks([{ pick: 13, teamKey: "me" }], "me", 12), 12);
  });
});
