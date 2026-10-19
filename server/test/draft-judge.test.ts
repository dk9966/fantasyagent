import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import type { BoardPlayer } from "../src/draft/board.ts";
import { CATEGORIES, EMPTY_LINE, type Category } from "../src/draft/categories.ts";
import { commentOnPick, writePlan } from "../src/draft/judge.ts";
import { reviewDraft } from "../src/draft/review.ts";
import type { CategoryScores } from "../src/draft/value.ts";

function mockModel(json: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: json }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 20, text: 20, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

const cats: Category[] = [...CATEGORIES];
const zero = Object.fromEntries(cats.map((c) => [c, 0])) as CategoryScores;
const field = { build: "balanced", winRate: 0.5, rivals: [] };

function player(key: string, s: Partial<CategoryScores>): BoardPlayer {
  return {
    playerKey: key,
    name: key,
    team: "BOS",
    positions: ["C"],
    adp: 1,
    yahooRank: null,
    espnRank: null,
    injuryStatus: null,
    gp: 70,
    line: EMPTY_LINE,
    scores: { ...zero, ...s },
    availability: 1,
    season: { ...zero, ...s },
  };
}

describe("commentOnPick", () => {
  it("returns validated commentary", async () => {
    const out = await commentOnPick(
      { round: 1, currentPick: 5, ourNextPick: 20, openSlots: [], builds: [], field, roster: { players: [], categoryProfile: {} }, candidates: [] },
      mockModel(
        JSON.stringify({
          pick: "Victor Wembanyama",
          whyNow: "He will not be there at 20.",
          puntImplication: "Leans toward punting FT%.",
          risks: ["Missed 24 games last season"],
          intelCited: [],
          rationale: "Best value on the board. Anchors a blocks build.",
        }),
      ),
    );
    assert.equal(out.pick, "Victor Wembanyama");
    assert.equal(out.risks.length, 1);
  });

  it("rejects output that breaks the schema", async () => {
    await assert.rejects(
      commentOnPick(
        { round: 1, currentPick: 5, ourNextPick: 20, openSlots: [], builds: [], field, roster: { players: [], categoryProfile: {} }, candidates: [] },
        mockModel(JSON.stringify({ pick: "X", whyNow: "y" })),
      ),
    );
  });
});

describe("writePlan", () => {
  it("returns a validated plan", async () => {
    const plan = await writePlan(
      { slot: 5, numTeams: 12, ourPicks: [5, 20], builds: [], field, rounds: [] },
      mockModel(
        JSON.stringify({
          summary: "Take the best big, then guards.",
          builds: [{ buildId: "punt:FT%", why: "Bigs fall to 5", anchors: ["Giannis"] }],
          rounds: [{ round: 1, pick: 5, targets: [{ name: "Giannis", why: "elite" }], fallback: "Luka" }],
          watchouts: ["Kawhi load management"],
        }),
      ),
    );
    assert.equal(plan.rounds[0]?.pick, 5);
  });
});

describe("reviewDraft", () => {
  it("ranks teams per category and grades our picks against the stored board", () => {
    const players = new Map([
      ["a", player("a", { REB: 2, BLK: 2 })],
      ["b", player("b", { AST: 2, "3PM": 1 })],
      ["c", player("c", { PTS: 1 })],
      ["d", player("d", { STL: 1 })],
    ]);
    const review = reviewDraft({
      picks: [
        { pick: 1, round: 1, teamKey: "us", playerKey: "a" },
        { pick: 2, round: 1, teamKey: "them", playerKey: "b" },
        { pick: 3, round: 2, teamKey: "them", playerKey: "c" },
        { pick: 4, round: 2, teamKey: "us", playerKey: "d" },
      ],
      players,
      ourTeamKey: "us",
      teamNames: new Map([["them", "Rivals"]]),
      categories: cats,
      rosterSize: 2,
      scoring: "categories",
      recommendations: new Map([
        [1, [{ playerKey: "a", name: "a", score: 3 }]],
        [4, [{ playerKey: "c", name: "c", score: 1 }]],
      ]),
    });
    assert.equal(review.ourRankByCategory.REB, 1);
    assert.equal(review.ourRankByCategory.AST, 2);
    assert.equal(review.teams.find((t) => t.teamKey === "them")?.name, "Rivals");
    assert.deepEqual(review.picks.map((p) => p.followed), [true, false]);
    assert.equal(review.followedRate, 0.5);
    assert.ok(review.teams.find((t) => t.isOurs)?.strong.includes("BLK"));
    assert.equal(review.teams.find((t) => t.isOurs)?.winPct, null);
    const vsRivals = review.teams.find((t) => t.teamKey === "them")?.winPct;
    assert.ok(vsRivals != null && vsRivals > 0 && vsRivals < 1);
  });
});
