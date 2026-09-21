import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateBreakout, weakestUnlockedDrop } from "../src/waivers/gate.ts";

const candidate = {
  playerKey: "add",
  name: "Breakout",
  lastGame: { fantasyPoints: 42, minutes: 34, started: true },
  recentFantasyPoints: [28],
  roleSupport: { teammateInjury: true, listedStarter: true, repeatedProduction: true },
  ownership: "fa" as const,
};

const drop = {
  playerKey: "drop",
  name: "Streamer",
  locked: false,
  recentAverage: 12,
  isRestNightOnly: false,
  undroppable: false,
};

describe("evaluateBreakout", () => {
  it("auto-claims a clear FA breakout against an unlocked drop", () => {
    const decision = evaluateBreakout({
      candidate,
      drop,
      league: { addsRemaining: 3, usesFaab: false, waiverType: "R" },
    });
    assert.equal(decision.action, "auto_fa");
  });

  it("never drops a locked player", () => {
    const decision = evaluateBreakout({
      candidate,
      drop: { ...drop, locked: true },
      league: { addsRemaining: 3, usesFaab: false, waiverType: "R" },
    });
    assert.equal(decision.action, "inbox");
  });

  it("inboxes FAAB even when the box score is extreme", () => {
    const decision = evaluateBreakout({
      candidate: { ...candidate, ownership: "waiver" },
      drop,
      league: { addsRemaining: 3, usesFaab: true, waiverType: "F" },
    });
    assert.equal(decision.action, "inbox");
  });

  it("rejects a 12-minute heater", () => {
    const decision = evaluateBreakout({
      candidate: {
        ...candidate,
        lastGame: { fantasyPoints: 40, minutes: 12, started: false },
        roleSupport: { teammateInjury: false, listedStarter: false, repeatedProduction: false },
      },
      drop,
      league: { addsRemaining: 3, usesFaab: false, waiverType: "R" },
    });
    assert.equal(decision.action, "inbox");
  });

  it("files a rolling waiver claim when the gate passes", () => {
    const decision = evaluateBreakout({
      candidate: { ...candidate, ownership: "waiver" },
      drop,
      league: { addsRemaining: 3, usesFaab: false, waiverType: "R" },
    });
    assert.equal(decision.action, "auto_waiver");
  });
});

describe("weakestUnlockedDrop", () => {
  it("ignores locked players", () => {
    const pick = weakestUnlockedDrop([
      { ...drop, playerKey: "star", name: "Star", locked: true, recentAverage: 1 },
      { ...drop, playerKey: "weak", name: "Weak", locked: false, recentAverage: 8 },
    ]);
    assert.equal(pick?.playerKey, "weak");
  });
});
