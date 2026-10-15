/**
 * Assemble backtest inputs for the forecast:
 *   pnpm --filter server forecast:fetch [--seasons 2022,2023]
 * Builds on the draft backtest's files (run backtest:fetch first) and writes
 * data/backtest/<season>/forecast.json. Birth dates are cached in birthdates.json.
 * `--news` also searches Google News for each player's preseason headlines
 * (slow, about 300 searches a season), cached in <season>/headlines.json.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { DATA_DIR, NAME_ALIASES, snapshotHtml } from "../backtest/fetch.js";
import { SEASONS } from "../backtest/seasons.js";
import { parseProjections } from "../backtest/sources/archive.js";
import { seasonPlayers, teamGames, type EspnSeasonPlayer } from "../backtest/sources/espn-history.js";
import type { Actuals, Preseason, Season } from "../backtest/types.js";
import { addDays } from "../dates.js";
import { PlayerIndex } from "../intel/match.js";
import { fetchFeed } from "../intel/rss.js";
import { googleNewsUrl, USER_AGENT } from "../intel/sources/feeds.js";
import { athleteBirthDate } from "../nba/espn.js";
import type { ForecastInput, ForecastSeason } from "./types.js";

const BIRTH_DATES = new URL("birthdates.json", DATA_DIR);
const LOOKUPS_AT_ONCE = 8;
/** Training camp and preseason: what the news said in the weeks before the opener. */
export const NEWS_WINDOW_DAYS = 35;
const SEARCHES_AT_ONCE = 3;
const SEARCH_RETRIES = 4;

/**
 * The one team whose schedule holds each of these periods, narrowing in order
 * until a single team is left. Reading teams off the schedule, not a site's
 * team column, keeps mid-season trades out of preseason inputs.
 */
export function teamPlaying(periods: number[], schedule: Record<string, Set<number>>): string | null {
  let candidates = Object.keys(schedule);
  for (const period of periods) {
    candidates = candidates.filter((team) => schedule[team]!.has(period));
    if (candidates.length <= 1) break;
  }
  return candidates.length === 1 ? candidates[0]! : null;
}

function asSets(schedule: Record<string, number[]>): Record<string, Set<number>> {
  return Object.fromEntries(Object.entries(schedule).map(([team, periods]) => [team, new Set(periods)]));
}

async function birthDates(ids: string[]): Promise<Record<string, string | null>> {
  const known: Record<string, string | null> = existsSync(BIRTH_DATES) ? JSON.parse(await readFile(BIRTH_DATES, "utf8")) : {};
  const missing = ids.filter((id) => !(id in known));
  for (let i = 0; i < missing.length; i += LOOKUPS_AT_ONCE) {
    const batch = missing.slice(i, i + LOOKUPS_AT_ONCE);
    const dates = await Promise.all(batch.map(athleteBirthDate));
    batch.forEach((id, j) => (known[id] = dates[j]!));
  }
  await writeFile(BIRTH_DATES, JSON.stringify(known));
  return known;
}

/** Google News titles about him dated inside the window. The search's own date filter is loose, so it is checked again here. */
async function searchHeadlines(name: string, openingDay: string): Promise<string[]> {
  const from = addDays(openingDay, -NEWS_WINDOW_DAYS);
  const url = googleNewsUrl(`"${name}" after:${from} before:${openingDay}`);
  const [start, end] = [Date.parse(from), Date.parse(openingDay)];
  for (let attempt = 1; ; attempt += 1) {
    try {
      const entries = await fetchFeed(url, USER_AGENT);
      return entries.filter((e) => e.publishedAt && e.publishedAt.getTime() >= start && e.publishedAt.getTime() < end).map((e) => e.title);
    } catch (error) {
      if (attempt >= SEARCH_RETRIES) throw error;
      await new Promise((r) => setTimeout(r, 10_000 * attempt));
    }
  }
}

/** Cached per season; `search` fills in the players not yet searched, saving as it goes. */
async function preseasonHeadlines(
  season: Season,
  players: Array<{ playerKey: string; name: string }>,
  openingDay: string,
  search: boolean,
): Promise<Record<string, string[]>> {
  const file = new URL(`${season}/headlines.json`, DATA_DIR);
  const known: Record<string, string[]> = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : {};
  if (!search) return known;
  const missing = players.filter((p) => !(p.playerKey in known));
  for (let i = 0; i < missing.length; i += SEARCHES_AT_ONCE) {
    const batch = missing.slice(i, i + SEARCHES_AT_ONCE);
    const found = await Promise.all(batch.map((p) => searchHeadlines(p.name, openingDay)));
    batch.forEach((p, j) => (known[p.playerKey] = found[j]!));
    await writeFile(file, JSON.stringify(known));
    await new Promise((r) => setTimeout(r, 500));
  }
  return known;
}

async function readJson<T>(url: URL): Promise<T> {
  if (!existsSync(url)) throw new Error(`Missing ${url.pathname}; run pnpm --filter server backtest:fetch first`);
  return JSON.parse(await readFile(url, "utf8")) as T;
}

export async function assembleForecastSeason(season: Season, searchNews = false): Promise<ForecastSeason> {
  const source = SEASONS[season];
  if (!source) throw new Error(`No sources configured for season ${season}`);
  const dir = new URL(`${season}/`, DATA_DIR);
  const preseason = await readJson<Preseason>(new URL("preseason.json", dir));
  const actuals = await readJson<Actuals>(new URL("actuals.json", dir));

  const [html, prior, older, oldest, schedule, priorSchedule] = await Promise.all([
    snapshotHtml(source.projections),
    seasonPlayers(season - 1, true),
    seasonPlayers(season - 2, false),
    seasonPlayers(season - 3, false),
    teamGames(season),
    teamGames(season - 1),
  ]);

  const projected = preseason.players.filter((p) => p.projection && p.espnId);
  const index = new PlayerIndex(projected.map((p) => ({ key: p.espnId!, name: p.name, team: p.team })));
  const projectionRank = new Map<string, number>();
  for (const p of parseProjections(html, source.projections.kind)) {
    const hit = index.find(NAME_ALIASES[p.name] ?? p.name, p.team) ?? index.find(p.name, p.team);
    if (hit && !projectionRank.has(hit.key)) projectionRank.set(hit.key, p.rank);
  }

  const seasons = [prior, older, oldest].map((list) => new Map(list.map((p) => [p.espnId, p])));
  const gamesIn = (players: Map<string, EspnSeasonPlayer>, id: string) => players.get(id)?.season?.gp ?? null;
  const periods = (games: Record<number, unknown> | undefined) => Object.keys(games ?? {}).map(Number).sort((a, b) => a - b);
  const current = asSets(schedule);
  const before = asSets(priorSchedule);
  const born = await birthDates(projected.map((p) => p.espnId!));
  const openingDay = actuals.days[0]!.date;
  const headlines = await preseasonHeadlines(season, projected, openingDay, searchNews);

  const players: ForecastInput[] = [];
  for (const row of projected) {
    const id = row.espnId!;
    const rank = projectionRank.get(id);
    if (rank == null) continue;
    const openingTeam = teamPlaying(periods(actuals.games[row.playerKey]), current);
    const priorTeam = teamPlaying(periods(seasons[0]!.get(id)?.games).reverse(), before);
    players.push({
      playerKey: row.playerKey,
      name: row.name,
      team: openingTeam ?? row.team,
      baseline: row.projection!,
      projectionRank: rank,
      marketRank: row.espnAdp != null ? row.adp : null,
      birthDate: born[id] ?? null,
      teamChanged: Boolean(openingTeam && priorTeam && openingTeam !== priorTeam),
      priorGames: seasons.map((list) => gamesIn(list, id)),
      headlines: headlines[row.playerKey] ?? null,
    });
  }

  return { season, label: source.label, openingDay, players, teamGames: schedule };
}

export async function loadForecastSeason(season: Season): Promise<{ inputs: ForecastSeason; actuals: Actuals }> {
  const dir = new URL(`${season}/`, DATA_DIR);
  return {
    inputs: await readJson<ForecastSeason>(new URL("forecast.json", dir)),
    actuals: await readJson<Actuals>(new URL("actuals.json", dir)),
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { seasons: { type: "string" }, news: { type: "boolean", default: false } } });
  const seasons = values.seasons ? values.seasons.split(",").map(Number) : Object.keys(SEASONS).map(Number);
  for (const season of seasons) {
    const data = await assembleForecastSeason(season, values.news);
    await writeFile(new URL(`${season}/forecast.json`, DATA_DIR), JSON.stringify(data));
    const count = (test: (p: ForecastInput) => boolean) => data.players.filter(test).length;
    console.log(
      `${data.label}: ${data.players.length} projected players, ${count((p) => p.teamChanged)} changed teams, ` +
        `${count((p) => p.priorGames.every((g) => g == null))} rookies, birth dates for ${count((p) => p.birthDate != null)}, ` +
        `headlines for ${count((p) => p.headlines != null)}`,
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
