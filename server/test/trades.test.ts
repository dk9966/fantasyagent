import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { suggestTrades } from "../src/trades/suggest.ts";
import type { LineupPlayer } from "../src/lineup/solver.ts";

function player(
  partial: Partial<LineupPlayer> & Pick<LineupPlayer, "playerKey" | "name" | "recentPoints">,
): LineupPlayer {
  return {
    editorialTeamAbbr: "BOS",
    eligiblePositions: ["PG", "G", "Util"],
    selectedPosition: "PG",
    status: null,
    statusFull: null,
    isEditable: true,
    isStarting: true,
    isUndroppable: false,
    percentOwned: 40,
    hasGame: true,
    ...partial,
  };
}

describe("suggestTrades", () => {
  it("does not offer locked players", () => {
    const ideas = suggestTrades({
      ourTeamKey: "us",
      ourPlayers: [
        { ...player({ playerKey: "ours-star", name: "Our Star", recentPoints: 8 }), locked: true },
      ],
      others: [
        {
          teamKey: "them",
          name: "Rival",
          players: [player({ playerKey: "their-pg", name: "Their PG", recentPoints: 35 })],
        },
      ],
    });
    assert.equal(ideas.length, 0);
  });

  it("offers an unlocked surplus for a better player", () => {
    const ideas = suggestTrades({
      ourTeamKey: "us",
      ourPlayers: [
        { ...player({ playerKey: "ours-weak", name: "Our Weak", recentPoints: 10 }), locked: false },
        { ...player({ playerKey: "ours-c", name: "Our C", recentPoints: 12, eligiblePositions: ["C", "Util"] }), locked: true },
      ],
      others: [
        {
          teamKey: "them",
          name: "Rival",
          players: [
            player({
              playerKey: "their-pg",
              name: "Their PG",
              recentPoints: 36,
              eligiblePositions: ["PG", "G", "Util"],
            }),
          ],
        },
      ],
    });
    assert.ok(ideas.length >= 1);
    assert.equal(ideas[0]?.send[0]?.playerKey, "ours-weak");
    assert.equal(ideas[0]?.receive[0]?.playerKey, "their-pg");
  });
});
