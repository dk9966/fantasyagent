import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBoard } from "../src/draft/board.ts";
import { CATEGORIES, EMPTY_LINE } from "../src/draft/categories.ts";
import { openStartingSlots } from "../src/draft/recommend.ts";
import { marketPick, runDraft } from "../src/backtest/draft.ts";
import { LEAGUE, ROSTER_POSITIONS } from "../src/backtest/league.ts";
import { mulberry32 } from "../src/backtest/rng.ts";
import type { Projected } from "../src/projections/blend.ts";

const POSITIONS = [["PG"], ["SG"], ["SF"], ["PF"], ["C"], ["PG", "SG"], ["SF", "PF"], ["PF", "C"]];

function board(size: number) {
  const rng = mulberry32(42);
  const projected: Projected[] = Array.from({ length: size }, (_, i) => {
    const scale = 1.6 - i / size;
    const stat = (base: number) => base * scale * (0.7 + 0.6 * rng());
    const fga = stat(14);
    const fta = stat(4);
    return {
      playerKey: `p${i}`,
      name: `Player ${i}`,
      team: "BOS",
      positions: POSITIONS[i % POSITIONS.length]!,
      espnId: null,
      adp: i + 1,
      espnAdp: null,
      yahooRank: null,
      espnRank: null,
      injuryStatus: null,
      projection: null,
      lastSeason: null,
      perGame: {
        ...EMPTY_LINE,
        PTS: stat(18), REB: stat(6), AST: stat(4), STL: stat(1), BLK: stat(0.7), TO: stat(2), "3PM": stat(1.8),
        FGA: fga, FGM: fga * (0.42 + 0.1 * rng()), FTA: fta, FTM: fta * (0.7 + 0.2 * rng()), MIN: 30,
      },
      gp: 70,
      applied: { gamesOut: 0, minutesShift: 0, outForSeason: false },
    };
  });
  return buildBoard({ projected, categoryNames: [...CATEGORIES], numTeams: LEAGUE.numTeams, rosterSize: LEAGUE.rounds });
}

describe("runDraft", () => {
  const small = board(220);

  it("fills twelve legal 13-man rosters with no player taken twice", () => {
    const { rosters } = runDraft({ board: small, ourSlot: 4, ourDrafter: "market", seed: 7 });
    const byKey = new Map(small.players.map((p) => [p.playerKey, p]));
    assert.equal(rosters.length, 12);
    assert.equal(new Set(rosters.flat()).size, 12 * 13);
    for (const roster of rosters) {
      assert.equal(roster.length, 13);
      assert.deepEqual(openStartingSlots(ROSTER_POSITIONS, roster.map((k) => byKey.get(k)!)), []);
    }
  });

  it("replays the same draft from the same seed, brain included", () => {
    const a = runDraft({ board: small, ourSlot: 9, ourDrafter: "brain", seed: 3 });
    const b = runDraft({ board: small, ourSlot: 9, ourDrafter: "brain", seed: 3 });
    assert.deepEqual(a.rosters, b.rosters);
    assert.ok(a.build);
  });

  it("varies opponents' picks with the seed", () => {
    const a = runDraft({ board: small, ourSlot: 1, ourDrafter: "market", seed: 1 });
    const b = runDraft({ board: small, ourSlot: 1, ourDrafter: "market", seed: 2 });
    assert.notDeepEqual(a.rosters, b.rosters);
  });
});

describe("marketPick", () => {
  const players = board(40).players;

  it("only takes a player who fills an open starting slot when picks run short", () => {
    const roster = players.filter((p) => p.positions.length === 1 && p.positions[0] !== "C").slice(0, 8);
    const open = openStartingSlots(ROSTER_POSITIONS, roster);
    assert.ok(open.includes("C"));
    const available = players.filter((p) => !roster.includes(p));
    for (let seed = 0; seed < 20; seed += 1) {
      const pick = marketPick(available, roster, open.length, 13, mulberry32(seed))!;
      assert.ok(pick.positions.includes("C"), `${pick.positions} fills no open slot`);
    }
  });

  it("skips players projected for no games", () => {
    const out = { ...players[0]!, gp: 0 };
    const pick = marketPick([out, ...players.slice(1)], [], 13, 1, mulberry32(1))!;
    assert.notEqual(pick.playerKey, out.playerKey);
  });
});
