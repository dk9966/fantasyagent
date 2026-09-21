import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { solveLineup, type LineupPlayer } from "../src/lineup/solver.ts";

function player(partial: Partial<LineupPlayer> & Pick<LineupPlayer, "playerKey" | "name">): LineupPlayer {
  return {
    editorialTeamAbbr: "LAL",
    eligiblePositions: ["PG", "SG", "G", "Util"],
    selectedPosition: "BN",
    status: null,
    statusFull: null,
    isEditable: true,
    isStarting: true,
    isUndroppable: false,
    percentOwned: 50,
    hasGame: true,
    recentPoints: 20,
    ...partial,
  };
}

const nbaSlots = [
  { position: "PG", count: 1 },
  { position: "SG", count: 1 },
  { position: "G", count: 1 },
  { position: "SF", count: 1 },
  { position: "PF", count: 1 },
  { position: "F", count: 1 },
  { position: "C", count: 1 },
  { position: "Util", count: 2 },
  { position: "BN", count: 3 },
  { position: "IL", count: 1 },
];

describe("solveLineup", () => {
  it("starts players with games and benches those without", () => {
    const players = [
      player({ playerKey: "1", name: "Star PG", eligiblePositions: ["PG", "G", "Util"], recentPoints: 40, selectedPosition: "BN" }),
      player({ playerKey: "2", name: "Off night", eligiblePositions: ["SG", "G", "Util"], recentPoints: 35, hasGame: false, isStarting: null }),
      player({ playerKey: "3", name: "Wing", eligiblePositions: ["SF", "F", "Util"], recentPoints: 30 }),
      player({ playerKey: "4", name: "Big", eligiblePositions: ["PF", "C", "F", "Util"], recentPoints: 28 }),
      player({ playerKey: "5", name: "Guard2", eligiblePositions: ["SG", "G", "Util"], recentPoints: 22 }),
      player({ playerKey: "6", name: "Forward2", eligiblePositions: ["PF", "F", "Util"], recentPoints: 18 }),
      player({ playerKey: "7", name: "Util guy", eligiblePositions: ["SF", "PF", "F", "Util"], recentPoints: 16 }),
      player({ playerKey: "8", name: "Center2", eligiblePositions: ["C", "Util"], recentPoints: 15 }),
      player({ playerKey: "9", name: "Bench", eligiblePositions: ["PG", "G", "Util"], recentPoints: 10 }),
      player({ playerKey: "10", name: "Out star", eligiblePositions: ["C", "Util"], recentPoints: 45, status: "O", selectedPosition: "C" }),
    ];
    const plan = solveLineup({ date: "2026-01-15", rosterPositions: nbaSlots, players });
    const byKey = Object.fromEntries(plan.assignments.map((a) => [a.playerKey, a.position]));
    assert.equal(byKey["1"], "PG");
    assert.equal(byKey["2"], "BN");
    assert.notEqual(byKey["10"], "C");
    assert.equal(byKey["10"], "IL");
    const starters = plan.assignments.filter((a) => !["BN", "IL"].includes(a.position));
    assert.ok(starters.every((s) => players.find((p) => p.playerKey === s.playerKey)?.hasGame !== false || s.playerKey === "10"));
    assert.ok(starters.every((s) => s.playerKey !== "2"));
  });

  it("will start a GTD only when no healthier option exists", () => {
    const players = [
      player({ playerKey: "gtd", name: "GTD PG", eligiblePositions: ["PG", "G", "Util"], status: "GTD", recentPoints: 40 }),
    ];
    const plan = solveLineup({
      date: "2026-01-15",
      rosterPositions: [{ position: "PG", count: 1 }, { position: "BN", count: 1 }],
      players,
    });
    assert.equal(plan.assignments[0]?.position, "PG");
  });
});
