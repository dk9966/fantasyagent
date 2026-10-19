import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildBoard } from "../src/live/board.ts";
import { leagueNotes, renderGameReport, reportExists, saveGameReport, stoodOut } from "../src/live/report.ts";
import type { LiveGame, LivePlayer } from "../src/nba/espn.ts";

const player = (over: Partial<LivePlayer>): LivePlayer => ({
  espnId: over.name ?? "1",
  name: "Player",
  team: "BOS",
  position: "G",
  starter: false,
  minutes: 0,
  stats: {},
  didNotPlay: false,
  reason: "",
  ejected: false,
  ...over,
});

const game: LiveGame = {
  id: "401809123",
  state: "post",
  startsAt: "2026-10-19T23:00:00Z",
  elapsed: 48,
  margin: 4,
  away: { abbr: "NYK", name: "Knicks", score: 108 },
  home: { abbr: "BOS", name: "Celtics", score: 112 },
  detail: "Final",
};

describe("stoodOut", () => {
  it("names a short start, a heavy bench run, a real absence, and an ejection", () => {
    const lines = stoodOut([
      player({ name: "Jalen Brunson", team: "NYK", starter: true, minutes: 14 }),
      player({ name: "Jayson Tatum", team: "BOS", starter: true, minutes: 36 }),
      player({ name: "Payton Pritchard", team: "BOS", minutes: 31, stats: { PTS: 18 } }),
      player({ name: "Kristaps Porzingis", team: "BOS", didNotPlay: true, reason: "RIGHT KNEE" }),
      player({ name: "Josh Hart", team: "NYK", didNotPlay: true, reason: "COACH'S DECISION" }),
      player({ name: "Miles McBride", team: "NYK", minutes: 12, ejected: true }),
    ]);
    assert.deepEqual(lines, [
      "Jalen Brunson (NYK) started and played 14 minutes.",
      "Payton Pritchard (BOS) came off the bench for 31 minutes.",
      "Kristaps Porzingis (BOS) did not play (right knee).",
      "Miles McBride (NYK) was ejected after 12 minutes.",
    ]);
  });
});

describe("leagueNotes", () => {
  const board = buildBoard({
    rosters: [
      { fantasyTeam: "Me", mine: true, players: [{ name: "Jalen Brunson", nbaTeam: "NYK" }] },
      { fantasyTeam: "Them", mine: false, players: [{ name: "Jayson Tatum", nbaTeam: "BOS" }] },
    ],
    wire: [{ name: "Miles McBride", nbaTeam: "NYK" }],
  });

  it("keeps your players and a wire player with real minutes", () => {
    const notes = leagueNotes(
      [
        player({ name: "Jalen Brunson", team: "NYK", starter: true, minutes: 14 }),
        player({ name: "Jayson Tatum", team: "BOS", starter: true, minutes: 36 }),
        player({ name: "Miles McBride", team: "NYK", minutes: 22 }),
        player({ name: "End Of Bench", team: "NYK", minutes: 4 }),
      ],
      [{ teamName: "Me", board }],
    );
    assert.deepEqual(notes, [
      "Jalen Brunson is on your roster and played 14 minutes.",
      "Miles McBride is on the wire and played 22 minutes.",
    ]);
  });
});

describe("renderGameReport", () => {
  it("writes the result, the box, and what the watcher found", () => {
    const text = renderGameReport({
      date: "2026-10-19",
      game,
      players: [
        player({
          name: "Jalen Brunson",
          team: "NYK",
          starter: true,
          minutes: 14,
          stats: { PTS: 8, REB: 2, AST: 3, STL: 0, BLK: 0, "3PM": 1, FGM: 3, FGA: 8, FTM: 1, FTA: 1, TO: 2 },
        }),
        player({ name: "Josh Hart", team: "NYK", didNotPlay: true, reason: "COACH'S DECISION" }),
        player({ name: "Jayson Tatum", team: "BOS", starter: true, minutes: 36, stats: { PTS: 28, REB: 9, AST: 4 } }),
      ],
      league: ["Jalen Brunson is on your roster and played 14 minutes."],
      notes: ["Ankle sprain, and he is out tomorrow."],
    });
    assert.match(text, /^# Knicks at Celtics/);
    assert.match(text, /October 19, 2026\. Final\. Knicks 108, Celtics 112\./);
    assert.match(text, /Jalen Brunson \(NYK\) started and played 14 minutes\./);
    assert.match(text, /## Your league/);
    assert.match(text, /Ankle sprain, and he is out tomorrow\./);
    assert.match(text, /\| Jalen Brunson \| 14 \| 8 \| 2 \| 3 \| 0 \| 0 \| 1 \| 3-8 \| 1-1 \| 2 \|/);
    assert.match(text, /Did not play: Josh Hart \(coach's decision\)\./);
    assert.match(text, /## Celtics/);
    assert.match(text, /Game 401809123\./);
  });

  it("says so when the night was ordinary", () => {
    const text = renderGameReport({
      date: "2026-10-19",
      game,
      players: [player({ name: "Jayson Tatum", team: "BOS", starter: true, minutes: 36 })],
      league: [],
      notes: [],
    });
    assert.match(text, /No starter left early/);
    assert.doesNotMatch(text, /## Your league/);
    assert.doesNotMatch(text, /## What the watcher found/);
  });

  it("writes each matchup once", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "game-reports-"));
    try {
      const report = { date: "2026-10-19", game, players: [], league: [], notes: [] };
      assert.equal(saveGameReport(report, dir), true);
      assert.equal(saveGameReport(report, dir), false);
      assert.equal(reportExists("2026-10-19", game, dir), true);
      const text = readFileSync(path.join(dir, "2026-10-19", "NYK-at-BOS.md"), "utf8");
      assert.match(text, /ESPN had no box score/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
