import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { playoffValue, qualifyProb, titleOdds } from "../src/draft/playoff.ts";

const format = { teams: 8, regularWeeks: 19, rounds: 3 };

describe("qualifyProb", () => {
  const opts = { numTeams: 16, categories: 9 };

  it("puts a .500 category record on the playoff line", () => {
    assert.ok(Math.abs(qualifyProb(0.5, format, opts) - 0.5) < 0.02);
  });

  it("makes a clearly better record likely to qualify", () => {
    assert.ok(qualifyProb(0.56, format, opts) > 0.8);
    assert.ok(qualifyProb(0.44, format, opts) < 0.2);
  });
});

describe("titleOdds", () => {
  it("is the chance of qualifying and then winning every round", () => {
    assert.equal(titleOdds(0.8, 0.5, 3), 0.8 * 0.5 ** 3);
  });
});

describe("playoffValue", () => {
  it("keeps a safe team ahead of a punt that might miss the bracket", () => {
    const safe = playoffValue(0.9, 0.55, 3);
    const risky = playoffValue(0.6, 0.75, 3);
    assert.ok(safe > risky);
  });

  it("prefers the better playoff team when both are safely in", () => {
    assert.ok(playoffValue(0.9, 0.7, 3) > playoffValue(0.9, 0.55, 3));
  });
});
