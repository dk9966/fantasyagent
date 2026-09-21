import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideBudget, type BudgetInput } from "../src/waivers/budget.ts";

const base: BudgetInput = {
  addsRemaining: 3,
  daysLeftInWeek: 5,
  weekGainGames: 1,
  weekGainPoints: 12,
  rosGain: 5,
  roleChange: false,
  tradeDeadlineWeek: false,
};

describe("decideBudget", () => {
  it("skips when no adds remain", () => {
    assert.equal(decideBudget({ ...base, addsRemaining: 0 }).action, "skip");
  });

  it("spends on a +2 game move early in the week", () => {
    assert.equal(decideBudget({ ...base, weekGainGames: 2 }).action, "spend_now");
  });

  it("holds a +1 game move early in the week", () => {
    assert.equal(decideBudget(base).action, "hold");
  });

  it("spends a +1 game move late in the week", () => {
    assert.equal(decideBudget({ ...base, daysLeftInWeek: 2 }).action, "spend_now");
  });

  it("keeps the last add in reserve unless it is a role change", () => {
    assert.equal(decideBudget({ ...base, addsRemaining: 1, weekGainGames: 2 }).action, "hold");
    assert.equal(decideBudget({ ...base, addsRemaining: 1, roleChange: true }).action, "spend_now");
  });

  it("only spends on role changes during trade-deadline week", () => {
    assert.equal(decideBudget({ ...base, tradeDeadlineWeek: true, weekGainGames: 3 }).action, "hold");
    assert.equal(decideBudget({ ...base, tradeDeadlineWeek: true, roleChange: true }).action, "spend_now");
  });

  it("spends freely without a cap when the move is a gain", () => {
    assert.equal(decideBudget({ ...base, addsRemaining: null }).action, "spend_now");
    assert.equal(decideBudget({ ...base, addsRemaining: null, weekGainPoints: -1, rosGain: -1 }).action, "skip");
  });
});
