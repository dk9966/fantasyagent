/**
 * Backtest the draft brain against past seasons:
 *   pnpm --filter server backtest [--seasons 2022,2026] [--runs 10] [--seed 1] [--room adp|punt]
 * Each run drafts once with the brain and once as the ADP control, on the same
 * seed and slot, then plays both leagues through the real season. In the
 * punting room most rivals lean toward a punt instead of drafting pure ADP.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { Category } from "../draft/categories.js";
import { valueUnder } from "../draft/value.js";
import { PLAYOFFS } from "../league.js";
import { normalizeAbbr } from "../nba/schedule.js";
import { runDraft, type Drafter, type RoomKind } from "./draft.js";
import { DATA_DIR } from "./fetch.js";
import { LEAGUE, preseasonBoard } from "./league.js";
import { mix, mulberry32, shuffle } from "./rng.js";
import { fantasyWeeks, playPlayoffs, playSeason, playoffGamesByTeam, type Record3, type SimPlayer, type TeamResult } from "./season.js";
import { SEASONS } from "./seasons.js";
import { ageOn } from "../forecast/features.js";
import type { ForecastSeason } from "../forecast/types.js";
import type { Actuals, Preseason, Season } from "./types.js";

/** A season is backtested only if this share of its top drafted players has an archived projection. */
const MIN_COVERAGE = 0.9;

type Side = {
  place: number;
  pct: number;
  madePlayoffs: boolean;
  playoffWins: number;
  champion: boolean;
  byCategory: Record<Category, Record3>;
  roster: string[];
};
type RunResult = { run: number; slot: number; build: string | null; brain: Side; control: Side };
type SeasonReport = {
  season: Season;
  label: string;
  projections: Preseason["projections"];
  coverage: number;
  runs: RunResult[];
};

/** Ages on opening night, from the forecast inputs when they have been fetched. */
async function loadAges(season: Season): Promise<Map<string, number>> {
  const file = new URL(`${season}/forecast.json`, DATA_DIR);
  if (!existsSync(file)) return new Map();
  const forecast = JSON.parse(await readFile(file, "utf8")) as ForecastSeason;
  return new Map(
    forecast.players.flatMap((p) => {
      const age = ageOn(p.birthDate, forecast.openingDay);
      return age == null ? [] : [[p.playerKey, age] as const];
    }),
  );
}

async function loadSeason(season: Season): Promise<{ preseason: Preseason; actuals: Actuals }> {
  const dir = new URL(`${season}/`, DATA_DIR);
  if (!existsSync(new URL("preseason.json", dir))) throw new Error(`No data for ${season}; run pnpm --filter server backtest:fetch first`);
  const read = async <T>(name: string) => JSON.parse(await readFile(new URL(name, dir), "utf8")) as T;
  return { preseason: await read<Preseason>("preseason.json"), actuals: await read<Actuals>("actuals.json") };
}

function backtestSeason(preseason: Preseason, actuals: Actuals, ages: ReadonlyMap<string, number>, runs: number, seed: number, room: RoomKind): RunResult[] {
  const board = preseasonBoard(preseason, ages);
  const none = new Set<Category>();
  const byKey = new Map(board.players.map((p) => [p.playerKey, p]));
  const sim = (keys: string[]): SimPlayer[] =>
    keys.map((key) => {
      const p = byKey.get(key)!;
      return { playerKey: key, positions: p.positions, value: valueUnder(p.scores, none, board.categories) };
    });
  const weeks = fantasyWeeks(actuals.days, LEAGUE.regularWeeks + LEAGUE.playoffRounds);
  const regular = weeks.slice(0, LEAGUE.regularWeeks);
  const bracket = weeks.slice(LEAGUE.regularWeeks);
  const teamOf = new Map(preseason.players.map((p) => [p.playerKey, p.team]));
  const gamesByTeam = playoffGamesByTeam(actuals.games, bracket, teamOf);
  for (const player of board.players) {
    const games = gamesByTeam.get(normalizeAbbr(player.team));
    if (games != null) player.playoffGames = games;
  }
  const slots = shuffle(Array.from({ length: LEAGUE.numTeams }, (_, i) => i + 1), mulberry32(mix(seed, preseason.season)));

  const results: RunResult[] = [];
  for (let run = 0; run < runs; run += 1) {
    const slot = slots[run % slots.length]!;
    const runSeed = mix(seed, preseason.season, run);
    const side = (drafter: Drafter) => {
      const draft = runDraft({ board, ourSlot: slot, ourDrafter: drafter, seed: runSeed, room });
      const rosters = draft.rosters.map(sim);
      const table = playSeason({
        rosters,
        weeks: regular,
        games: actuals.games,
        categories: board.categories,
        rng: mulberry32(mix(runSeed, 7)),
      });
      const bracketResult = playPlayoffs({
        table,
        weeks: bracket,
        rosters,
        games: actuals.games,
        categories: board.categories,
        teams: PLAYOFFS.teams,
      });
      const ours = table.find((t: TeamResult) => t.slot === slot)!;
      const result: Side = {
        place: ours.place,
        pct: ours.pct,
        madePlayoffs: ours.place <= PLAYOFFS.teams,
        playoffWins: bracketResult.wins.get(slot) ?? 0,
        champion: bracketResult.champion === slot,
        byCategory: ours.byCategory,
        roster: draft.rosters[slot - 1]!.map((key) => byKey.get(key)!.name),
      };
      return { result, build: draft.build };
    };
    const brain = side("brain");
    const control = side("market");
    results.push({ run: run + 1, slot, build: brain.build, brain: brain.result, control: control.result });
    const finish = (s: Side) => `${ordinal(s.place)}${s.champion ? ", title" : s.madePlayoffs ? `, playoffs (${s.playoffWins})` : ""}`;
    console.log(`  run ${run + 1}: slot ${slot}, brain ${finish(brain.result)}, control ${finish(control.result)}, ${brain.build}`);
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
    `  playoffs: brain ${runs.filter((r) => r.brain.madePlayoffs).length}/${runs.length}, control ${runs.filter((r) => r.control.madePlayoffs).length}/${runs.length}`,
    `  titles: brain ${runs.filter((r) => r.brain.champion).length}/${runs.length}, control ${runs.filter((r) => r.control.champion).length}/${runs.length}`,
    `  brain by category: ${categories.map((c) => `${c} ${pct(catRate(c))}`).join(", ")}`,
    `  builds: ${[...builds].sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b} x${n}`).join(", ")}`,
  ];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      seasons: { type: "string" },
      runs: { type: "string", default: "10" },
      seed: { type: "string", default: "1" },
      room: { type: "string", default: "adp" },
      out: { type: "string", default: "report.json" },
    },
  });
  const seasons = values.seasons ? values.seasons.split(",").map(Number) : Object.keys(SEASONS).map(Number);
  const runs = Number(values.runs);
  const seed = Number(values.seed);
  if (values.room !== "adp" && values.room !== "punt") throw new Error(`--room must be adp or punt, not ${values.room}`);
  const room: RoomKind = values.room;

  const reports: SeasonReport[] = [];
  const skipped: Array<{ season: Season; reason: string }> = [];
  const lines: string[] = [];
  for (const season of seasons) {
    const [{ preseason, actuals }, ages] = await Promise.all([loadSeason(season), loadAges(season)]);
    const coverage = preseason.coverage.projected / Math.max(1, preseason.coverage.checked);
    if (coverage < MIN_COVERAGE) {
      const reason = `projection coverage ${pct(coverage)} is below ${pct(MIN_COVERAGE)}`;
      skipped.push({ season, reason });
      console.log(`${preseason.label}: skipped, ${reason}`);
      continue;
    }
    console.log(`${preseason.label} (FantasyPros projections captured ${preseason.projections.capturedAt.slice(0, 8)}, coverage ${pct(coverage)})`);
    const results = backtestSeason(preseason, actuals, ages, runs, seed, room);
    reports.push({ season, label: preseason.label, projections: preseason.projections, coverage, runs: results });
    lines.push(...summarize(preseason.label, results));
  }
  if (reports.length > 1) lines.push(...summarize("All seasons", reports.flatMap((r) => r.runs)));

  console.log(`\n${lines.join("\n")}`);
  const out = new URL(values.out, DATA_DIR);
  await writeFile(out, JSON.stringify({ seed, runs, room, generatedAt: new Date().toISOString(), seasons: reports, skipped }, null, 2));
  console.log(`\nWrote ${out.pathname}`);
}

await main();
