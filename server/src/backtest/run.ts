/**
 * Backtest the draft brain against past seasons:
 *   pnpm --filter server backtest [--seasons 2022,2026] [--runs 10] [--seed 1]
 * Each run drafts once with the brain and once as the ADP control, on the same
 * seed and slot, then plays both leagues through the real season.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { Category } from "../draft/categories.js";
import { valueUnder } from "../draft/value.js";
import { runDraft, type Drafter } from "./draft.js";
import { DATA_DIR } from "./fetch.js";
import { LEAGUE, preseasonBoard } from "./league.js";
import { mix, mulberry32, shuffle } from "./rng.js";
import { fantasyWeeks, playSeason, type Record3, type SimPlayer, type TeamResult } from "./season.js";
import { SEASONS } from "./seasons.js";
import type { Actuals, Preseason, Season } from "./types.js";

/** A season is backtested only if this share of its top drafted players has an archived projection. */
const MIN_COVERAGE = 0.9;

type Side = { place: number; pct: number; byCategory: Record<Category, Record3>; roster: string[] };
type RunResult = { run: number; slot: number; build: string | null; brain: Side; control: Side };
type SeasonReport = {
  season: Season;
  label: string;
  projections: Preseason["projections"];
  coverage: number;
  runs: RunResult[];
};

async function loadSeason(season: Season): Promise<{ preseason: Preseason; actuals: Actuals }> {
  const dir = new URL(`${season}/`, DATA_DIR);
  if (!existsSync(new URL("preseason.json", dir))) throw new Error(`No data for ${season}; run pnpm --filter server backtest:fetch first`);
  const read = async <T>(name: string) => JSON.parse(await readFile(new URL(name, dir), "utf8")) as T;
  return { preseason: await read<Preseason>("preseason.json"), actuals: await read<Actuals>("actuals.json") };
}

function backtestSeason(preseason: Preseason, actuals: Actuals, runs: number, seed: number): RunResult[] {
  const board = preseasonBoard(preseason);
  const none = new Set<Category>();
  const byKey = new Map(board.players.map((p) => [p.playerKey, p]));
  const sim = (keys: string[]): SimPlayer[] =>
    keys.map((key) => {
      const p = byKey.get(key)!;
      return { playerKey: key, positions: p.positions, value: valueUnder(p.scores, none, board.categories) };
    });
  const weeks = fantasyWeeks(actuals.days, LEAGUE.weeks);
  const slots = shuffle(Array.from({ length: LEAGUE.numTeams }, (_, i) => i + 1), mulberry32(mix(seed, preseason.season)));

  const results: RunResult[] = [];
  for (let run = 0; run < runs; run += 1) {
    const slot = slots[run % slots.length]!;
    const runSeed = mix(seed, preseason.season, run);
    const side = (drafter: Drafter) => {
      const draft = runDraft({ board, ourSlot: slot, ourDrafter: drafter, seed: runSeed });
      const table = playSeason({
        rosters: draft.rosters.map(sim),
        weeks,
        games: actuals.games,
        categories: board.categories,
        rng: mulberry32(mix(runSeed, 7)),
      });
      const ours = table.find((t: TeamResult) => t.slot === slot)!;
      const result: Side = {
        place: ours.place,
        pct: ours.pct,
        byCategory: ours.byCategory,
        roster: draft.rosters[slot - 1]!.map((key) => byKey.get(key)!.name),
      };
      return { result, build: draft.build };
    };
    const brain = side("brain");
    const control = side("market");
    results.push({ run: run + 1, slot, build: brain.build, brain: brain.result, control: control.result });
    console.log(`  run ${run + 1}: slot ${slot}, brain ${ordinal(brain.result.place)}, control ${ordinal(control.result.place)}, ${brain.build}`);
  }
  return results;
}

function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

function summarize(title: string, runs: RunResult[]): string[] {
  const brain = runs.map((r) => r.brain.place);
  const control = runs.map((r) => r.control.place);
  const gain = mean(runs.map((r) => r.control.place - r.brain.place));
  const wins = runs.filter((r) => r.brain.place < r.control.place).length;
  const losses = runs.filter((r) => r.brain.place > r.control.place).length;
  const categories = Object.keys(runs[0]?.brain.byCategory ?? {}) as Category[];
  const catRate = (cat: Category) => {
    const t = runs.reduce((acc, r) => ({ w: acc.w + r.brain.byCategory[cat].w, l: acc.l + r.brain.byCategory[cat].l, t: acc.t + r.brain.byCategory[cat].t }), { w: 0, l: 0, t: 0 });
    return (t.w + t.t / 2) / Math.max(1, t.w + t.l + t.t);
  };
  const builds = new Map<string, number>();
  for (const r of runs) builds.set(r.build ?? "none", (builds.get(r.build ?? "none") ?? 0) + 1);
  return [
    `${title}: brain mean place ${mean(brain).toFixed(2)} (median ${median(brain)}), top 3 in ${brain.filter((p) => p <= 3).length}/${runs.length}`,
    `  control (drafting by ADP) mean place ${mean(control).toFixed(2)} (median ${median(control)})`,
    `  brain vs control: ${gain >= 0 ? "+" : ""}${gain.toFixed(2)} places per run; better in ${wins}, worse in ${losses}, tied in ${runs.length - wins - losses}`,
    `  category win rate: brain ${pct(mean(runs.map((r) => r.brain.pct)))}, control ${pct(mean(runs.map((r) => r.control.pct)))}`,
    `  brain by category: ${categories.map((c) => `${c} ${pct(catRate(c))}`).join(", ")}`,
    `  builds: ${[...builds].sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b} x${n}`).join(", ")}`,
  ];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { seasons: { type: "string" }, runs: { type: "string", default: "10" }, seed: { type: "string", default: "1" } },
  });
  const seasons = values.seasons ? values.seasons.split(",").map(Number) : Object.keys(SEASONS).map(Number);
  const runs = Number(values.runs);
  const seed = Number(values.seed);

  const reports: SeasonReport[] = [];
  const skipped: Array<{ season: Season; reason: string }> = [];
  const lines: string[] = [];
  for (const season of seasons) {
    const { preseason, actuals } = await loadSeason(season);
    const coverage = preseason.coverage.projected / Math.max(1, preseason.coverage.checked);
    if (coverage < MIN_COVERAGE) {
      const reason = `projection coverage ${pct(coverage)} is below ${pct(MIN_COVERAGE)}`;
      skipped.push({ season, reason });
      console.log(`${preseason.label}: skipped, ${reason}`);
      continue;
    }
    console.log(`${preseason.label} (FantasyPros projections captured ${preseason.projections.capturedAt.slice(0, 8)}, coverage ${pct(coverage)})`);
    const results = backtestSeason(preseason, actuals, runs, seed);
    reports.push({ season, label: preseason.label, projections: preseason.projections, coverage, runs: results });
    lines.push(...summarize(preseason.label, results));
  }
  if (reports.length > 1) lines.push(...summarize("All seasons", reports.flatMap((r) => r.runs)));

  console.log(`\n${lines.join("\n")}`);
  await writeFile(new URL("report.json", DATA_DIR), JSON.stringify({ seed, runs, generatedAt: new Date().toISOString(), seasons: reports, skipped }, null, 2));
  console.log(`\nWrote ${new URL("report.json", DATA_DIR).pathname}`);
}

await main();
