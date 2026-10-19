import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMPTY_LINE, type StatLine } from "../src/draft/categories.ts";
import { buildPrepBoard } from "../src/prep/board.ts";
import type { PlayerNews } from "../src/prep/news.ts";
import { applyShift, parseTeamStats, reconcileTeams, shiftRotation, type RosterLine, type TeamRates } from "../src/prep/team.ts";
import { seasonLine, type YahooPlayer } from "../src/prep/yahoo.ts";

const line = (partial: Partial<StatLine>): StatLine => ({ ...EMPTY_LINE, ...partial });
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const rates = (value: number): TeamRates => ({ FGA: value, FTA: value, REB: value, AST: value });
const roster = (team: string, minutes: number[], partial: Partial<StatLine> = {}): RosterLine[] =>
  minutes.map((MIN, i) => ({ id: `${team}${i}`, team, gp: 82, perGame: line({ MIN, FGA: MIN / 3, FGM: MIN / 6, REB: MIN / 6, AST: MIN / 10, ...partial }) }));

describe("yahoo season lines", () => {
  it("turns season totals into a per-game line and skips players without games", () => {
    const block = {
      stats: [
        { stat: { stat_id: "0", value: "50" } },
        { stat: { stat_id: "12", value: "1000" } },
        { stat: { stat_id: "2", value: "-" } },
      ],
    };
    const parsed = seasonLine(block);
    assert.equal(parsed?.gp, 50);
    near(parsed!.perGame.PTS, 20);
    assert.equal(parsed!.perGame.MIN, 0);
    assert.equal(seasonLine({ stats: [{ stat: { stat_id: "0", value: "-" } }] }), null);
  });
});

describe("team budgets", () => {
  it("takes a crowded rotation's minutes off the bench and spares full-load starters", () => {
    const lines = roster("MEM", [36, 30, 20, 10]);
    const factors = shiftRotation(lines, -82 * 10);
    assert.equal(factors[0], 1);
    assert.ok(factors[3]! < factors[2]! && factors[2]! < factors[1]! && factors[1]! < 1);
    const cut = lines.reduce((sum, l, i) => sum + l.gp * l.perGame.MIN * (1 - factors[i]!), 0);
    near(cut, 82 * 10, 1e-3);
  });

  it("hands a thin rotation's minutes to the bench without pushing anyone past a full load", () => {
    const lines = roster("CLE", [34, 20, 10]);
    const factors = shiftRotation(lines, 82 * 10);
    assert.ok(factors.every((f) => f > 1));
    assert.ok(34 * factors[0]! <= 36 + 1e-9);
    const added = lines.reduce((sum, l, i) => sum + l.gp * l.perGame.MIN * (factors[i]! - 1), 0);
    near(added, 82 * 10, 1e-3);
  });

  it("cuts a crowded team in full and fills half of a thin team's gap", () => {
    const lines = [...roster("AAA", [20, 20, 20]), ...roster("BBB", [20, 20]), ...roster("CCC", [20, 20, 20, 20, 20])];
    const { players, teams } = reconcileTeams(lines, { AAA: rates(1), BBB: rates(1), CCC: rates(1) });
    assert.equal(players.get("AAA0")!.minutesFactor, 1);
    near(players.get("BBB0")!.minutesFactor, 1.25, 1e-3);
    near(players.get("CCC4")!.minutesFactor, 0.6, 1e-3);
    near(teams.find((t) => t.team === "CCC")!.minutesLoad, 5 / 3);
  });

  it("moves a stat toward the team's budget both ways, within bounds", () => {
    const lines = [
      ...roster("AAA", [30, 30]),
      ...roster("BBB", [30, 30], { AST: 1 }),
      ...roster("CCC", [30, 30], { AST: 12 }),
    ];
    const { players } = reconcileTeams(lines, { AAA: rates(1), BBB: rates(1), CCC: rates(1) });
    assert.equal(players.get("AAA0")!.usageFactor.AST, 1);
    assert.equal(players.get("BBB0")!.usageFactor.AST, 1.15);
    assert.equal(players.get("CCC0")!.usageFactor.AST, 0.85);
  });

  it("keeps percentages and rebuilds points from the makes", () => {
    const before = line({ MIN: 30, PTS: 22, FGA: 16, FGM: 8, "3PM": 2, FTA: 5, FTM: 4, TO: 3, STL: 1.5 });
    const after = applyShift(before, { minutesFactor: 1, usageFactor: { FGA: 0.9, FTA: 1, REB: 1, AST: 1 } });
    near(after.FGM / after.FGA, 0.5);
    near(after.PTS, 22 * (2 * 7.2 + 1.8 + 4) / (2 * 8 + 2 + 4));
    near(after.TO, 2.7);
    assert.equal(after.STL, 1.5);
  });

  it("reads per-game team rates from ESPN's byteam payload, skipping opponent blocks", () => {
    const json = {
      categories: [{ names: ["avgFieldGoalsAttempted", "avgFreeThrowsAttempted", "avgRebounds", "avgAssists"] }, { names: null }],
      teams: [{ team: { abbreviation: "GSW" }, categories: [{ values: [88, 22, 44, 28] }, { values: [90, 20, 45, 25] }] }],
    };
    assert.deepEqual(parseTeamStats(json), { GS: { FGA: 88, FTA: 22, REB: 44, AST: 28 } });
  });
});

describe("prep board", () => {
  const player = (id: string, rank: number, partial: Partial<YahooPlayer> = {}): YahooPlayer => ({
    yahooId: id,
    name: `Player ${id}`,
    team: `T${Number(id) % 3}`,
    positions: ["SF"],
    status: null,
    injuryNote: null,
    adp: rank,
    percentDrafted: 1,
    rank,
    projection: { perGame: line({ PTS: 30 - rank, REB: 5, AST: 3, FGA: 12, FGM: 6, FTA: 3, FTM: 2.4, "3PM": 1 }), gp: 70 },
    lastSeason: { perGame: line({ MIN: 30 }), gp: 70 },
    ...partial,
  });
  const news = (id: string, games: number, confidence: "low" | "high"): PlayerNews => ({
    yahooId: id,
    name: `Player ${id}`,
    status: "injured",
    outlook: "down",
    summary: "",
    reddit: null,
    items: [],
    adjustment: { games, minutesShift: 0, confidence },
    adjustmentReason: "Hurt.",
  });
  const build = (newsById: Map<string, PlayerNews>) =>
    buildPrepBoard({
      yahoo: Array.from({ length: 12 }, (_, i) => player(String(i + 1), i + 1)),
      espn: [],
      teamStats: {},
      news: newsById,
      league: { name: "Test", numTeams: 2, rosterSize: 3, categories: ["PTS", "REB", "AST", "FG%"] },
    });

  it("keeps only players inside the drafted pool plus 15% on value or market", () => {
    const board = build(new Map());
    assert.equal(board.league.poolSize, 7);
    assert.ok(board.players.length <= 12 && board.players.every((p) => p.valueRank <= 7 || p.marketRank <= 7));
  });

  it("applies researched games at the researcher's confidence and says so", () => {
    const high = build(new Map([["1", news("1", -20, "high")]])).players.find((p) => p.id === "1")!;
    const low = build(new Map([["1", news("1", -20, "low")]])).players.find((p) => p.id === "1")!;
    assert.equal(high.final.gp, 50);
    assert.equal(low.final.gp, 60);
    assert.match(low.notes[0]!, /low confidence, 50% weight/);
  });
});
