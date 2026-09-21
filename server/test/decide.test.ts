import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide } from "../src/waivers/decide.ts";
import type { Verdict } from "../src/waivers/judge.ts";

const verdict = (partial: Partial<Verdict>): Verdict => ({
  verdict: "add_now",
  confidence: 0.9,
  horizon: "both",
  roleChange: true,
  evidence: [],
  risks: [],
  rationale: "Looks good.",
  suggestedFaabBid: null,
  ...partial,
});

const gateAuto = { action: "auto_fa" as const, reason: "gate ok" };
const gateInbox = { action: "inbox" as const, reason: "box score not extreme" };
const spend = { action: "spend_now" as const, reason: "+2 games" };
const hold = { action: "hold" as const, reason: "hold one" };

describe("decide", () => {
  it("auto-executes only when gate, budget, and judge all agree", () => {
    assert.equal(decide({ gate: gateAuto, budget: spend, verdict: verdict({}) }).action, "auto");
  });

  it("judge can demote an auto to inbox but never promote past the gate", () => {
    assert.equal(decide({ gate: gateAuto, budget: spend, verdict: verdict({ confidence: 0.5 }) }).action, "inbox");
    assert.equal(decide({ gate: gateInbox, budget: spend, verdict: verdict({ confidence: 1 }) }).action, "inbox");
  });

  it("budget hold keeps a move in the inbox instead of auto", () => {
    assert.equal(decide({ gate: gateAuto, budget: hold, verdict: verdict({}) }).action, "inbox");
  });

  it("watch and pass verdicts stay out of the inbox", () => {
    assert.equal(decide({ gate: gateInbox, budget: spend, verdict: verdict({ verdict: "watch" }) }).action, "watch");
    assert.equal(decide({ gate: gateInbox, budget: spend, verdict: verdict({ verdict: "pass" }) }).action, "pass");
  });

  it("falls back to gate + budget when no judge is configured", () => {
    assert.equal(decide({ gate: gateAuto, budget: spend, verdict: null }).action, "auto");
    assert.equal(decide({ gate: gateInbox, budget: hold, verdict: null }).action, "inbox");
    assert.equal(decide({ gate: gateInbox, budget: { action: "skip", reason: "no adds" }, verdict: null }).action, "pass");
  });
});
