import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardPlayer } from "../src/draft/board.ts";
import { CATEGORIES, type Category } from "../src/draft/categories.ts";
import { nextPickForSlot, orderFromPicks, pickNumber, picksForSlot, slotFromPicks, slotOfPick } from "../src/draft/order.ts";
import {
  buildFit,
  buildWeights,
  candidateBuilds,
  PUNT_PENALTY,
  temperature,
  type BuildFit,
} from "../src/draft/punt.ts";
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
    scores: scores(s),
    availability: gp > 0 ? 1 : 0,
  };
}

const cats: Category[] = [...CATEGORIES];

describe("candidateBuilds", () => {
  it("offers balanced, singles, and combos the league allows", () => {
    const builds = candidateBuilds(cats);
    assert.equal(builds[0]?.id, "balanced");
    assert.equal(builds.length, 1 + 9 + 6);
    const eightCat = candidateBuilds(cats.filter((c) => c !== "TO"));
    assert.ok(eightCat.every((b) => !b.punt.includes("TO")));
  });
});

describe("buildFit", () => {
  const available = [
    player("giannis", 3, { PTS: 2, REB: 2, "FT%": -2 }),
    player("guard", 4, { PTS: 1.5, AST: 2, "FT%": 1 }),
    player("late", 40, { BLK: 1 }),
  ];

  it("charges a penalty per punted category", () => {
    const balanced = buildFit({ build: { id: "balanced", punt: [] }, categories: cats, roster: [], available: [], remainingPicks: [] });
    const punt = buildFit({ build: { id: "p", punt: ["FT%"] }, categories: cats, roster: [], available: [], remainingPicks: [] });
    assert.equal(balanced.fit, 0);
    assert.equal(punt.fit, -PUNT_PENALTY);
  });

  it("counts roster strength only in surviving categories", () => {
    const roster = [scores({ REB: 2, "FT%": -3 })];
    const punt = buildFit({ build: { id: "p", punt: ["FT%"] }, categories: cats, roster, available: [], remainingPicks: [] });
    assert.equal(punt.rosterStrength, 2);
  });

  it("simulates our picks with players likely to still be there", () => {
    const fit = buildFit({ build: { id: "balanced", punt: [] }, categories: cats, roster: [], available, remainingPicks: [30] });
    // Giannis and the guard go before pick 30; only "late" can be simulated.
    assert.equal(fit.simulatedValue, 1);
  });

  it("lists anchors whose value rises under the punt", () => {
    const fit = buildFit({ build: { id: "p", punt: ["FT%"] }, categories: cats, roster: [], available, remainingPicks: [] });
    assert.deepEqual(fit.anchors.map((a) => a.playerKey), ["giannis"]);
  });
});

describe("buildWeights", () => {
  const fits: BuildFit[] = [
    { build: { id: "a", punt: [] }, fit: 5, rosterStrength: 0, simulatedValue: 0, anchors: [] },
    { build: { id: "b", punt: ["TO"] }, fit: 3, rosterStrength: 0, simulatedValue: 0, anchors: [] },
  ];

  it("hedges early and commits late", () => {
    const early = buildWeights(fits, 1, null);
    const late = buildWeights(fits, 10, null);
    assert.ok(temperature(1) > temperature(10));
    assert.ok(early.get("a")! < late.get("a")!);
    assert.ok(late.get("a")! > 0.99);
    assert.ok(Math.abs(early.get("a")! + early.get("b")! - 1) < 1e-9);
  });

  it("honours a committed build", () => {
    const w = buildWeights(fits, 1, "b");
    assert.equal(w.get("b"), 1);
    assert.equal(w.get("a"), 0);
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
