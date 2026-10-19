import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMPTY_LINE, type StatLine } from "../src/draft/categories.ts";
import { mulberry32 } from "../src/backtest/rng.ts";
import { fantasyWeeks, playPlayoffs, roundRobin, scoreMatchup, standings, startersOn, type SimPlayer, type TeamResult } from "../src/backtest/season.ts";

const line = (stats: Partial<StatLine>): StatLine => ({ ...EMPTY_LINE, ...stats });

function days(from: string, count: number): Array<{ period: number; date: string }> {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => ({ period: i + 1, date: new Date(start + i * 86_400_000).toISOString().slice(0, 10) }));
}

describe("fantasyWeeks", () => {
  it("runs week 1 from opening night through the first Sunday, then Monday to Sunday", () => {
    const weeks = fantasyWeeks(days("2025-10-21", 30), 3);
    assert.deepEqual(weeks[0], [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(weeks[1], [7, 8, 9, 10, 11, 12, 13]);
    assert.equal(weeks.length, 3);
  });

  it("skips calendar days without games, such as the All-Star break", () => {
    const schedule = days("2025-10-20", 21).filter((d) => d.date !== "2025-10-29" && d.date !== "2025-10-30");
    const weeks = fantasyWeeks(schedule, 3);
    assert.deepEqual(weeks[1]!.length, 5);
  });

  it("refuses a season shorter than the weeks asked for", () => {
    assert.throws(() => fantasyWeeks(days("2025-10-21", 10), 20), /need 20/);
  });
});

describe("roundRobin", () => {
  it("pairs every team with every other exactly once over n - 1 rounds", () => {
    const rounds = roundRobin(12);
    assert.equal(rounds.length, 11);
    const seen = new Set<string>();
    for (const round of rounds) {
      assert.equal(new Set(round.flat()).size, 12);
      for (const [a, b] of round) seen.add([a, b].sort().join("-"));
    }
    assert.equal(seen.size, 66);
  });
});

describe("scoreMatchup", () => {
  it("takes percentages from the week's makes and attempts, not averages of games", () => {
    // B went 1/1 and 8/20: a 70% average of games, but 9/21 = 42.9% for the week.
    const a = line({ FGM: 10, FGA: 20 });
    const b = line({ FGM: 9, FGA: 21 });
    assert.equal(scoreMatchup(a, b, ["FG%"])["FG%"], "W");
  });

  it("gives turnovers to the team with fewer and calls exact ties", () => {
    const result = scoreMatchup(line({ TO: 10, PTS: 100 }), line({ TO: 14, PTS: 100 }), ["TO", "PTS"]);
    assert.equal(result.TO, "W");
    assert.equal(result.PTS, "T");
  });
});

describe("standings", () => {
  const rec = (slot: number, w: number, l: number, t: number) => ({ slot, record: { w, l, t }, byCategory: {} as never });

  it("ranks by category win percentage with ties counting half", () => {
    const table = standings([rec(1, 90, 90, 0), rec(2, 100, 80, 0), rec(3, 89, 89, 2)], mulberry32(1));
    assert.deepEqual(table.map((t) => t.slot), [2, 1, 3]);
    assert.equal(table[0]!.place, 1);
  });

  it("breaks an equal percentage by category wins", () => {
    const table = standings([rec(1, 88, 88, 4), rec(2, 90, 90, 0)], mulberry32(1));
    assert.deepEqual(table.map((t) => t.slot), [2, 1]);
  });
});

describe("startersOn", () => {
  const center = (key: string, value: number): SimPlayer => ({ playerKey: key, positions: ["C"], value });

  it("never starts a player without a box score that day", () => {
    const roster = [center("a", 5), center("b", 1)];
    const starters = startersOn(1, roster, { b: { 1: line({ PTS: 10 }) } });
    assert.deepEqual(starters, ["b"]);
  });

  it("picks starters on preseason value, not on what they went on to score", () => {
    const roster = [center("a", 3), center("b", 2), center("c", 1), center("d", 0.5), center("e", 0.2), center("f", 0.1)];
    const games = Object.fromEntries(roster.map((p, i) => [p.playerKey, { 1: line({ PTS: 10 * (i + 1) }) }]));
    // Two C and three Util slots: the five best by value start; f scored most but sits.
    const starters = startersOn(1, roster, games);
    assert.equal(starters.length, 5);
    assert.ok(!starters.includes("f"));
  });
});

describe("playPlayoffs", () => {
  const empty = { w: 0, l: 0, t: 0 };
  const seed = (slot: number): TeamResult => ({ slot, place: slot, pct: 0, record: empty, byCategory: {} as never });
  const roster = (key: string): SimPlayer[] => [{ playerKey: key, positions: ["C"], value: 1 }];
  const points = (bySlot: Record<number, number>, period: number) => {
    const games: Record<string, Record<number, StatLine>> = {};
    for (const [slot, pts] of Object.entries(bySlot)) games[`p${slot}`] = { ...games[`p${slot}`], [period]: line({ PTS: pts }) };
    return games;
  };

  it("gives a tied week to the higher seed", () => {
    const table = [seed(1), seed(2)];
    const result = playPlayoffs({
      table,
      weeks: [[1]],
      rosters: [roster("p1"), roster("p2")],
      games: { ...points({ 1: 10 }, 1), ...points({ 2: 10 }, 1) },
      categories: ["PTS"],
      teams: 2,
    });
    assert.equal(result.champion, 1);
    assert.equal(result.rounds[0]![0]!.winner, 1);
  });

  it("reseeds, so an upset does not stay in its original half", () => {
    const table = [1, 2, 3, 4, 5, 6, 7, 8].map(seed);
    const rosters = table.map((t) => roster(`p${t.slot}`));
    const round1 = points({ 1: 5, 8: 30, 2: 20, 7: 1, 3: 20, 6: 1, 4: 20, 5: 1 }, 1);
    const result = playPlayoffs({
      table,
      weeks: [[1], [2]],
      rosters,
      games: round1,
      categories: ["PTS"],
      teams: 8,
    });
    const pairs = result.rounds[1]!.map((m) => [m.higher, m.lower].sort((a, b) => a - b).join("-"));
    assert.deepEqual(pairs.sort(), ["2-8", "3-4"]);
  });
});
