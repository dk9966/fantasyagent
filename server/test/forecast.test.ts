import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMPTY_LINE, type StatLine } from "../src/draft/categories.ts";
import { featureVector } from "../src/forecast/features.ts";
import { teamPlaying } from "../src/forecast/history.ts";
import { inSeasonForecast } from "../src/forecast/inseason.ts";
import { VOLUME_STATS, type ForecastModel, type VolumeStat } from "../src/forecast/model.ts";
import { preseasonForecast } from "../src/forecast/preseason.ts";
import { logistic, ridge, robustRidge, sigmoid } from "../src/forecast/regression.ts";
import { toneOf } from "../src/forecast/tone.ts";
import type { ForecastInput } from "../src/forecast/types.ts";

const line = (partial: Partial<StatLine>): StatLine => ({ ...EMPTY_LINE, ...partial });
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const each = (value: number) => Object.fromEntries(VOLUME_STATS.map((s) => [s, value])) as Record<VolumeStat, number>;

const input = (partial: Partial<ForecastInput> = {}): ForecastInput => ({
  playerKey: "espn.1",
  name: "Test Player",
  team: "BOS",
  baseline: { perGame: line({ MIN: 30, PTS: 20, FGA: 15, FGM: 7.5, FTA: 4, FTM: 3 }), gp: 70 },
  projectionRank: 50,
  marketRank: 50,
  birthDate: "1999-10-20",
  teamChanged: false,
  priorGames: [70, 70, 70],
  headlines: null,
  ...partial,
});

const flat: ForecastModel = {
  fittedOn: [],
  rates: Object.fromEntries(VOLUME_STATS.map((s) => [s, { features: ["market"], coef: [0] }])) as ForecastModel["rates"],
  games: { features: ["bias"], coef: [0] },
  risk: { features: ["bias"], coef: [0] },
  padding: each(10),
  availabilityPadding: 20,
  freshRole: 0.5,
};

describe("regression", () => {
  it("ridge recovers an exact linear relation when the penalty is zero", () => {
    const X = [[1, 0], [1, 1], [1, 2], [1, 3]];
    const beta = ridge(X, [1, 3, 5, 7], [1, 1, 1, 1], 0);
    near(beta[0]!, 1);
    near(beta[1]!, 2);
  });
  it("robust ridge ignores a single outlier that pulls least squares", () => {
    const X = [[1], [1], [1], [1], [1]];
    const y = [1, 1, 1, 1, 21];
    near(ridge(X, y, [1, 1, 1, 1, 1], 0)[0]!, 5);
    assert.ok(Math.abs(robustRidge(X, y, [1, 1, 1, 1, 1], 0)[0]! - 1) < 0.05);
  });
  it("logistic matches the base rate with only an intercept", () => {
    const beta = logistic([[1], [1], [1], [1]], [1, 0, 0, 0], [1, 1, 1, 1], 0);
    near(sigmoid(beta[0]!), 0.25, 1e-6);
  });
});

describe("featureVector", () => {
  it("is zero when the market agrees and he is at peak age", () => {
    const x = featureVector(input({ birthDate: "1999-10-20" }), "2026-10-20");
    near(x.market, 0);
    near(x.age, 0, 1e-3);
    assert.equal(x.rookie, 0);
  });
  it("reads a market that drafts him twice as early as positive", () => {
    near(featureVector(input({ projectionRank: 88, marketRank: 38 }), "2026-10-20").market, Math.log(2));
  });
  it("reads a few spots apart at the top of the board as a small gap", () => {
    assert.ok(featureVector(input({ projectionRank: 1, marketRank: 4 }), "2026-10-20").market > -0.25);
  });
  it("marks a player with no prior games as a rookie, never as a team changer", () => {
    const x = featureVector(input({ priorGames: [null, null, null], teamChanged: true }), "2026-10-20");
    assert.equal(x.rookie, 1);
    assert.equal(x.teamChanged, 0);
  });
});

describe("preseasonForecast", () => {
  it("returns the baseline untouched under a zero model", () => {
    const f = preseasonForecast(input(), "2026-10-20", flat);
    assert.deepEqual(f.perGame, input().baseline.perGame);
    near(f.gp, 70);
    near(f.risk, 0.5);
  });
  it("scales attempts and keeps the baseline shooting percentage", () => {
    const model = { ...flat, rates: { ...flat.rates, FGA: { features: ["market" as const], coef: [0.1 / Math.log(2)] } } };
    const f = preseasonForecast(input({ projectionRank: 88, marketRank: 38 }), "2026-10-20", model);
    near(f.perGame.FGA, 16.5);
    near(f.perGame.FGM / f.perGame.FGA, 0.5);
  });
  it("caps any single correction at a quarter of the baseline", () => {
    const model = { ...flat, rates: { ...flat.rates, PTS: { features: ["market" as const], coef: [10] } } };
    near(preseasonForecast(input({ projectionRank: 100, marketRank: 50 }), "2026-10-20", model).perGame.PTS, 25);
  });
});

describe("inSeasonForecast", () => {
  const prior = { perGame: line({ PTS: 20, MIN: 30 }), gp: 82 * 0.8 };
  const games = (n: number, partial: Partial<StatLine>) => Array.from({ length: n }, () => line(partial));

  it("pads what he has played with the preseason line", () => {
    const f = inSeasonForecast(prior, { games: games(10, { PTS: 30, MIN: 30 }), teamGames: 10 }, flat);
    near(f.rest.PTS, (10 * 20 + 10 * 30) / 20);
  });
  it("trusts new games more when the preseason line describes an old role", () => {
    const soFar = { games: games(5, { PTS: 30, MIN: 36 }), teamGames: 5 };
    const settled = inSeasonForecast(prior, soFar, flat);
    const fresh = inSeasonForecast(prior, soFar, flat, { freshRole: true });
    assert.ok(fresh.rest.PTS > settled.rest.PTS);
    near(fresh.rest.PTS, (5 * 20 + 5 * 30) / 10);
  });
  it("moves availability toward the games he has actually played and takes known absences off", () => {
    const missed = inSeasonForecast(prior, { games: games(2, { PTS: 20 }), teamGames: 10 }, flat);
    const rate = (20 * 0.8 + 2) / (20 + 10);
    near(missed.remaining, 72 * rate);
    const out = inSeasonForecast(prior, { games: games(2, { PTS: 20 }), teamGames: 10 }, flat, { gamesOut: 12 });
    near(out.remaining, 60 * rate);
  });
  it("blends played games and the rest into a season average", () => {
    const f = inSeasonForecast(prior, { games: games(10, { PTS: 30 }), teamGames: 10 }, { ...flat, availabilityPadding: 1e9 });
    near(f.season.PTS, (10 * 30 + f.remaining * f.rest.PTS) / (10 + f.remaining));
  });
});

describe("toneOf", () => {
  it("reads injury, role, and noise from headlines", () => {
    const tone = toneOf([
      "Zion Williamson will not be ready for start of NBA season, Pelicans GM says - The Washington Post",
      "Zion Williamson (foot) to be reevaluated in 2 weeks - NBA.com",
      "Tyrese Maxey focused on reaching another level - Yahoo Sports",
      "Is this the year of the breakout for Jalen Green? - The Ringer",
      "Coach says Gordon Hayward will come off the bench in a reduced role - ESPN",
      "Zion Williamson 2025-26 Stats per Game - NBA - ESPN",
    ]);
    assert.deepEqual(tone, { headlines: 5, injury: 1, positive: 1, negative: 1 });
  });
  it("counts the same headline from two publishers once", () => {
    assert.equal(toneOf(["Star cleared for camp - ESPN", "Star cleared for camp - Yahoo"]).headlines, 1);
  });
});

describe("teamPlaying", () => {
  const schedule = { BOS: new Set([1, 2, 4]), NY: new Set([1, 3, 4]), MIA: new Set([2, 3]) };
  it("narrows to the one team that played on each of his game days", () => {
    assert.equal(teamPlaying([1, 2], schedule), "BOS");
    assert.equal(teamPlaying([3, 4], schedule), "NY");
  });
  it("returns null when no single team fits", () => {
    assert.equal(teamPlaying([1, 4], schedule), null);
    assert.equal(teamPlaying([1, 2, 3], { BOS: new Set([1, 2]), NY: new Set([1, 2]) }), null);
  });
  it("reads the team from his first games, so a later trade does not change it", () => {
    assert.equal(teamPlaying([2, 3, 4], schedule), "MIA");
  });
});
