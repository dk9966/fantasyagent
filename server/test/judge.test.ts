import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { judgePair } from "../src/waivers/judge.ts";
import type { PairDossier } from "../src/waivers/dossier.ts";

const player = (name: string, perGame: number): PairDossier["add"] => ({
  playerKey: name,
  name,
  team: "BOS",
  positions: ["SG", "G"],
  status: null,
  statusFull: null,
  percentOwned: 30,
  hasRecentNotes: true,
  projection: {
    perGame,
    last5Avg: perGame,
    lastMonthAvg: perGame,
    seasonAvg: perGame,
    recentMinutes: 30,
    seasonMinutes: 24,
    minutesTrend: 0.25,
    roleChange: true,
  },
  recentGames: [],
  news: [],
  teammatesOut: [],
  gamesThisWeek: ["2026-01-14", "2026-01-16"],
  usableGames: 2,
});

const dossier: PairDossier = {
  league: {
    scoringType: "headpoint",
    isPointsLeague: true,
    categories: [],
    weekEnd: "2026-01-18",
    daysLeftInWeek: 5,
    weeksLeft: 12,
    addsRemaining: 3,
    maxWeeklyAdds: 4,
    usesFaab: false,
    waiverType: "R",
    tradeDeadlineWeek: false,
  },
  add: player("Breakout Guy", 28),
  drop: player("Streamer", 12),
  gain: { weekGainPoints: 32, weekGainGames: 1, rosGain: 40, categoryGain: null },
  budget: { action: "spend_now", reason: "Role change with rest-of-season upside" },
  teamNeeds: ["C"],
};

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

describe("judgePair", () => {
  it("returns a validated verdict from the model", async () => {
    const verdict = await judgePair(
      dossier,
      mockModel(
        JSON.stringify({
          verdict: "add_now",
          play: "injury_fill",
          confidence: 0.82,
          horizon: "both",
          roleChange: true,
          evidence: ["30 minutes over the last five games vs 24 season"],
          risks: ["Starter could return in two weeks"],
          rationale: "Minutes are up and the box score follows. Streamer has only two games left anyway.",
          suggestedFaabBid: null,
        }),
      ),
    );
    assert.equal(verdict.verdict, "add_now");
    assert.equal(verdict.play, "injury_fill");
    assert.ok(verdict.confidence > 0.8);
  });

  it("rejects a malformed verdict", async () => {
    await assert.rejects(judgePair(dossier, mockModel(JSON.stringify({ verdict: "yolo" }))));
  });
});
