/**
 * Build the draft prep board into server/data/prep/board.json.
 *
 *   pnpm --filter server prep            # reuse fetched sources, re-read news
 *   pnpm --filter server prep --fetch    # pull Yahoo, ESPN, and team stats again
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { leagueCategories } from "../draft/categories.js";
import { OUR_LEAGUE } from "../league.js";
import { ESPN_SEASON, konaUrl, parseKonaPlayers } from "../projections/espn.js";
import { buildPrepBoard } from "./board.js";
import { loadNews } from "./news.js";
import { parseTeamStats } from "./team.js";
import { fetchYahooPool } from "./yahoo.js";

export const PREP_DIR = fileURLToPath(new URL("../../data/prep/", import.meta.url));
export const BOARD_FILE = join(PREP_DIR, "board.json");

const ESPN_POOL = 800;
const TEAM_STATS_URL = `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byteam?season=${ESPN_SEASON - 1}&seasontype=2&limit=30`;

async function fetchJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json", ...headers } });
  if (!res.ok) throw new Error(`${url} failed (${res.status})`);
  return res.json();
}

function fetchEspnPool(): Promise<unknown> {
  const filter = {
    players: {
      limit: ESPN_POOL,
      offset: 0,
      sortDraftRanks: { sortPriority: 100, sortAsc: true, value: "STANDARD" },
      filterStatsForSourceIds: { value: [0, 1] },
      filterStatsForSplitTypeIds: { value: [0] },
    },
  };
  return fetchJson(konaUrl(ESPN_SEASON), { "x-fantasy-filter": JSON.stringify(filter) });
}

/** Read a saved source, or fetch and save it. */
async function source<T>(file: string, refresh: boolean, load: () => Promise<T>): Promise<T> {
  const path = join(PREP_DIR, file);
  if (!refresh && existsSync(path)) return JSON.parse(await readFile(path, "utf8")) as T;
  const value = await load();
  await writeFile(path, JSON.stringify(value));
  return value;
}

async function main() {
  const refresh = process.argv.includes("--fetch");
  await mkdir(PREP_DIR, { recursive: true });
  const [yahoo, espn, teamStats, news] = await Promise.all([
    source("yahoo.json", refresh, fetchYahooPool),
    source("espn.json", refresh, async () => parseKonaPlayers(await fetchEspnPool())),
    source("team-stats.json", refresh, () => fetchJson(TEAM_STATS_URL)),
    loadNews(join(PREP_DIR, "news")),
  ]);

  const board = buildPrepBoard({
    yahoo,
    espn,
    teamStats: parseTeamStats(teamStats),
    news,
    league: {
      name: OUR_LEAGUE.name,
      numTeams: OUR_LEAGUE.numTeams,
      rosterSize: OUR_LEAGUE.rosterPositions.filter((r) => r.position !== "IL").reduce((sum, r) => sum + r.count, 0),
      categories: leagueCategories(OUR_LEAGUE.categories),
    },
  });
  await writeFile(BOARD_FILE, JSON.stringify(board));
  console.log(`prep board: ${board.players.length} players, ${news.size} with news, pool ${board.league.poolSize} -> ${BOARD_FILE}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
