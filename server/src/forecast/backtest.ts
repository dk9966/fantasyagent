/**
 * Score the forecast one season at a time, each with a model fit on the other seasons:
 *   pnpm --filter server forecast:backtest [--lambda 0.002] [--rate market,age] [--games bias,market] [--risk ...]
 * The baseline is the consensus projection exactly as published.
 * Writes data/backtest/forecast-report.json.
 */
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { StatLine } from "../draft/categories.js";
import { DATA_DIR } from "../backtest/fetch.js";
import { SEASONS } from "../backtest/seasons.js";
import { isFresh, type Feature } from "./features.js";
import { average, CHECKPOINTS, DEFAULT_FIT, fitModel, inScoredPool, MIN_REST_GAMES, samples, split, type FitOptions, type Sample } from "./fit.js";
import { loadForecastSeason } from "./history.js";
import { inSeasonForecast } from "./inseason.js";
import { RISK_GAMES_MISSED, SEASON_GAMES, type VolumeStat } from "./model.js";
import { preseasonForecast } from "./preseason.js";

const SHOWN: VolumeStat[] = ["MIN", "PTS", "REB", "AST", "3PM", "STL", "BLK", "TO"];
/** A per-game average over fewer games is mostly noise, so it is not scored. */
const MIN_SCORED_GAMES = 20;
const RISK_BUCKETS = [0, 0.2, 0.3, 0.4, 0.5, 0.6, 1];

type Tally = Map<string, number[]>;
const add = (tally: Tally, key: string, value: number) => tally.set(key, [...(tally.get(key) ?? []), value]);
const mean = (xs: number[] = []) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

type RiskRow = { p: number; base: number; missed: boolean };

function scoreSeason(test: Sample[], train: Sample[], options: FitOptions, tally: Tally, risks: RiskRow[]): void {
  const model = fitModel(train, options);
  const trainRate = mean(train.map((s) => (s.games.length <= SEASON_GAMES - RISK_GAMES_MISSED ? 1 : 0)));
  const season = test[0]!.season;

  for (const s of test) {
    const forecast = preseasonForecast(s.input, s.openingDay, model);
    const base = s.input.baseline;
    const lines = s.games.map((g) => g.line);

    if (lines.length >= MIN_SCORED_GAMES) {
      const actual = average(lines);
      for (const stat of SHOWN) {
        add(tally, `pre:${stat}:consensus`, Math.abs(base.perGame[stat] - actual[stat]));
        add(tally, `pre:${stat}:ours`, Math.abs(forecast.perGame[stat] - actual[stat]));
        add(tally, `pre:${stat}:consensus:${season}`, Math.abs(base.perGame[stat] - actual[stat]));
        add(tally, `pre:${stat}:ours:${season}`, Math.abs(forecast.perGame[stat] - actual[stat]));
      }
    }
    for (const [who, gp] of [["consensus", base.gp], ["ours", forecast.gp]] as const) {
      add(tally, `gp:${who}`, Math.abs(gp - lines.length));
      add(tally, `gp:${who}:${season}`, Math.abs(gp - lines.length));
      add(tally, `gpbias:${who}`, lines.length - gp);
      add(tally, `gpsq:${who}`, (lines.length - gp) ** 2);
    }
    risks.push({ p: forecast.risk, base: trainRate, missed: lines.length <= SEASON_GAMES - RISK_GAMES_MISSED });

    for (const c of CHECKPOINTS) {
      const cut = split(s, c);
      if (!cut) continue;
      const left = cut.soFar.seasonGames! - c;
      const update = inSeasonForecast(forecast, cut.soFar, model, { freshRole: isFresh(s.input) });
      add(tally, `left:${c}:consensus`, Math.abs((left * base.gp) / SEASON_GAMES - cut.rest.length));
      add(tally, `left:${c}:ours`, Math.abs(update.remaining - cut.rest.length));
      if (cut.rest.length < MIN_REST_GAMES || !cut.soFar.games.length) continue;
      const target = average(cut.rest);
      const toDate = average(cut.soFar.games);
      for (const stat of SHOWN) {
        const err = (line: StatLine) => Math.abs(line[stat] - target[stat]);
        add(tally, `in:${c}:${stat}:consensus`, err(base.perGame));
        add(tally, `in:${c}:${stat}:toDate`, err(toDate));
        add(tally, `in:${c}:${stat}:ours`, err(update.rest));
      }
    }
  }
}

const change = (ours: number, base: number) => `${ours <= base ? "" : "+"}${((100 * (ours - base)) / base).toFixed(1)}%`;
const pad = (s: string | number, n: number) => String(s).padStart(n);

function brier(rows: RiskRow[], p: (r: RiskRow) => number): number {
  return mean(rows.map((r) => (p(r) - (r.missed ? 1 : 0)) ** 2));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { lambda: { type: "string" }, rate: { type: "string" }, games: { type: "string" }, risk: { type: "string" } },
  });
  const features = (flag: string | undefined, fallback: Feature[]) => (flag == null ? fallback : (flag.split(",").filter(Boolean) as Feature[]));
  const options: FitOptions = {
    rate: features(values.rate, DEFAULT_FIT.rate),
    games: features(values.games, DEFAULT_FIT.games),
    risk: features(values.risk, DEFAULT_FIT.risk),
    lambda: values.lambda == null ? DEFAULT_FIT.lambda : Number(values.lambda),
  };
  const seasonIds = Object.keys(SEASONS).map(Number);
  const all = samples(await Promise.all(seasonIds.map(loadForecastSeason)));

  const tally: Tally = new Map();
  const risks: RiskRow[] = [];
  for (const season of seasonIds) {
    scoreSeason(
      all.filter((s) => s.season === season && inScoredPool(s.input)),
      all.filter((s) => s.season !== season),
      options,
      tally,
      risks,
    );
  }
  const m = (key: string) => mean(tally.get(key));
  const out: string[] = [];

  out.push("Preseason per-game error (mean absolute), drafted players with 20+ games, 5 seasons");
  out.push(`${"stat".padEnd(5)}${pad("consensus", 11)}${pad("ours", 8)}${pad("change", 9)}   by season (change)`);
  for (const stat of SHOWN) {
    const bySeason = seasonIds.map((s) => change(m(`pre:${stat}:ours:${s}`), m(`pre:${stat}:consensus:${s}`))).join(" ");
    out.push(`${stat.padEnd(5)}${pad(m(`pre:${stat}:consensus`).toFixed(3), 11)}${pad(m(`pre:${stat}:ours`).toFixed(3), 8)}${pad(change(m(`pre:${stat}:ours`), m(`pre:${stat}:consensus`)), 9)}   ${bySeason}`);
  }

  out.push("", "Games played, all drafted players");
  const rmse = (who: string) => Math.sqrt(m(`gpsq:${who}`));
  out.push(`  mean absolute error: consensus ${m("gp:consensus").toFixed(1)}, ours ${m("gp:ours").toFixed(1)} (${change(m("gp:ours"), m("gp:consensus"))})`);
  out.push(`  root mean square error: consensus ${rmse("consensus").toFixed(1)}, ours ${rmse("ours").toFixed(1)} (${change(rmse("ours"), rmse("consensus"))})`);
  out.push(`  bias (actual - projected): consensus ${m("gpbias:consensus").toFixed(1)}, ours ${m("gpbias:ours").toFixed(1)}`);
  out.push(`  by season: ${seasonIds.map((s) => `${SEASONS[s]!.label} ${m(`gp:consensus:${s}`).toFixed(1)} -> ${m(`gp:ours:${s}`).toFixed(1)}`).join(", ")}`);

  out.push("", `Injury risk: chance of missing ${RISK_GAMES_MISSED}+ games`);
  const ours = brier(risks, (r) => r.p);
  const flat = brier(risks, (r) => r.base);
  out.push(`  Brier score: ours ${ours.toFixed(4)}, same rate for everyone ${flat.toFixed(4)} (${change(ours, flat)}); actual rate ${(100 * mean(risks.map((r) => (r.missed ? 1 : 0)))).toFixed(0)}%`);
  for (let i = 0; i < RISK_BUCKETS.length - 1; i += 1) {
    const [lo, hi] = [RISK_BUCKETS[i]!, RISK_BUCKETS[i + 1]!];
    const bucket = risks.filter((r) => r.p >= lo && r.p < hi);
    if (!bucket.length) continue;
    out.push(`  predicted ${pad(Math.round(100 * lo), 2)}-${Math.round(100 * hi)}%: ${pad(bucket.length, 4)} players, predicted ${(100 * mean(bucket.map((r) => r.p))).toFixed(0)}%, actual ${(100 * mean(bucket.map((r) => (r.missed ? 1 : 0)))).toFixed(0)}%`);
  }

  out.push("", "In-season: rest-of-season per-game error after N team games (consensus / season to date / ours)");
  out.push(`${"games".padEnd(6)}${SHOWN.map((s) => pad(s, 20)).join("")}`);
  for (const c of CHECKPOINTS) {
    const cells = SHOWN.map((stat) => pad(["consensus", "toDate", "ours"].map((w) => m(`in:${c}:${stat}:${w}`).toFixed(2)).join("/"), 20));
    out.push(`${String(c).padEnd(6)}${cells.join("")}`);
  }
  out.push("", "In-season: games left, error (consensus pace / ours)");
  out.push(`  ${CHECKPOINTS.map((c) => `after ${c}: ${m(`left:${c}:consensus`).toFixed(1)} / ${m(`left:${c}:ours`).toFixed(1)}`).join(", ")}`);

  console.log(out.join("\n"));
  const report = Object.fromEntries([...tally].map(([key, xs]) => [key, { mean: mean(xs), n: xs.length }]));
  const file = new URL("forecast-report.json", DATA_DIR);
  await writeFile(file, JSON.stringify({ options, generatedAt: new Date().toISOString(), brier: { ours, flat }, report }, null, 2));
  console.log(`\nWrote ${file.pathname}`);
}

await main();
