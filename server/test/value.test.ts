import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  categoryGain,
  categoryPool,
  categoryWeights,
  categoryZ,
  fantasyPointsFor,
  pointsGain,
  projectPerGame,
  usableGames,
  type DaySlot,
} from "../src/waivers/value.ts";

describe("projectPerGame", () => {
  it("blends recent windows and renormalizes when some are missing", () => {
    const p = projectPerGame({
      last5Avg: 30,
      lastMonthAvg: null,
      seasonAvg: 20,
      recentMinutes: null,
      seasonMinutes: null,
      teammateOutAtPosition: false,
    });
    assert.ok(Math.abs(p.perGame - (30 * 0.5 + 20 * 0.2) / 0.7) < 1e-9);
    assert.equal(p.roleChange, false);
    assert.equal(p.minutesTrend, null);
  });

  it("flags a role change only when minutes jump and a teammate is out", () => {
    const base = { last5Avg: 25, lastMonthAvg: 20, seasonAvg: 18, recentMinutes: 32, seasonMinutes: 24 };
    assert.equal(projectPerGame({ ...base, teammateOutAtPosition: true }).roleChange, true);
    assert.equal(projectPerGame({ ...base, teammateOutAtPosition: false }).roleChange, false);
    assert.equal(projectPerGame({ ...base, recentMinutes: 25, teammateOutAtPosition: true }).roleChange, false);
  });

  it("bumps a confirmed role change before the minutes show it", () => {
    const base = { last5Avg: 20, lastMonthAvg: 20, seasonAvg: 20, recentMinutes: 18, seasonMinutes: 18, teammateOutAtPosition: false };
    const p = projectPerGame({ ...base, confirmedRole: true });
    assert.equal(p.roleChange, true);
    assert.ok(p.perGame > projectPerGame(base).perGame);
  });
});

describe("usableGames", () => {
  const days: DaySlot[] = [
    { date: "2026-01-12", teamsPlaying: new Set(["BOS", "LAL"]), openSlots: 1, lowestStarterProj: 10 },
    { date: "2026-01-13", teamsPlaying: new Set(["BOS"]), openSlots: 0, lowestStarterProj: 22 },
    { date: "2026-01-14", teamsPlaying: new Set(["LAL"]), openSlots: 0, lowestStarterProj: 22 },
  ];

  it("counts open-slot days and days where the player beats the weakest starter", () => {
    assert.equal(usableGames("BOS", 15, days), 1);
    assert.equal(usableGames("BOS", 25, days), 2);
    assert.equal(usableGames("LAL", 15, days), 1);
  });
});

describe("pointsGain", () => {
  it("multiplies per-game value by usable games", () => {
    const g = pointsGain({ addPerGame: 20, addGames: 4, dropPerGame: 18, dropGames: 2, weeksLeft: 10 });
    assert.equal(g.weekGainPoints, 44);
    assert.equal(g.weekGainGames, 2);
    assert.ok(Math.abs(g.rosGain - 2 * 3.5 * 10) < 1e-9);
  });
});

describe("fantasyPointsFor", () => {
  it("applies Yahoo modifiers to a Yahoo-keyed stat line", () => {
    const pts = fantasyPointsFor(
      { PTS: 20, REB: 10, AST: 5, ST: 2, BLK: 1, TO: 3, "3PTM": 2 },
      { PTS: 1, REB: 1.2, AST: 1.5, ST: 3, BLK: 3, TO: -1, "3PTM": 0.5 },
    );
    assert.equal(pts, 20 + 12 + 7.5 + 6 + 3 - 3 + 1);
  });

  it("returns null when nothing maps", () => {
    assert.equal(fantasyPointsFor({ PTS: 10 }, { DD: 1 }), null);
  });
});

describe("categories", () => {
  it("weights our weak categories and treats turnovers as negative", () => {
    const pool = categoryPool(
      [
        { PTS: 10, TO: 1 },
        { PTS: 20, TO: 3 },
        { PTS: 30, TO: 2 },
      ],
      ["PTS", "TO"],
    );
    const addZ = categoryZ({ PTS: 30, TO: 3 }, pool);
    const dropZ = categoryZ({ PTS: 10, TO: 1 }, pool);
    assert.ok(addZ.PTS! > 0 && addZ.TO! < 0);
    const weights = categoryWeights({ PTS: 50, TO: 10 }, { PTS: 100, TO: 10 });
    assert.equal(weights.PTS, 1.5);
    assert.equal(weights.TO, 1);
    assert.ok(categoryGain(addZ, dropZ, weights) > 0);
  });
});
