/**
 * This season's inputs, from the same sources the model was trained on: the
 * FantasyPros consensus and its ADP page (Yahoo column for the market), ESPN
 * for identity, schedule, box scores, and birth dates, and Google News for
 * preseason headlines. Yahoo's API publishes no player projections.
 */
import { pooledFtaRate } from "../backtest/fetch.js";
import { parseAdp, parseProjections, withAttempts } from "../backtest/sources/archive.js";
import { seasonDays, seasonPlayers, teamGames, type EspnSeasonPlayer } from "../backtest/sources/espn-history.js";
import { cached, DAY, HOUR } from "../cache.js";
import { addDays } from "../dates.js";
import type { StatLine } from "../draft/categories.js";
import { PlayerIndex } from "../intel/match.js";
import { fetchFeed } from "../intel/rss.js";
import { googleNewsUrl, USER_AGENT } from "../intel/sources/feeds.js";
import { log } from "../log.js";
import { athleteBirthDate } from "../nba/espn.js";
import { ESPN_SEASON } from "../projections/espn.js";
import { NEWS_WINDOW_DAYS, teamPlaying } from "./history.js";
import type { ForecastInput } from "./types.js";

const FP_PROJECTIONS = "https://www.fantasypros.com/nba/projections/overall.php";
const FP_ADP = "https://www.fantasypros.com/nba/adp/overall.php";
const LOOKUPS_AT_ONCE = 6;

export type LivePlayer = {
  input: ForecastInput;
  positions: string[];
  /** Box scores so far this season, by scoring period. */
  games: Record<number, StatLine>;
};

export type LiveSeason = {
  season: number;
  openingDay: string;
  days: Array<{ period: number; date: string }>;
  teamGames: Record<string, number[]>;
  players: LivePlayer[];
};

async function page(url: string): Promise<string> {
  return cached("forecast_page", url, 6 * HOUR, async () => {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) throw new Error(`${url} returned ${res.status}`);
    return res.text();
  });
}

function birthDate(espnId: string): Promise<string | null> {
  return cached("espn_birth_date", espnId, 90 * DAY, () => athleteBirthDate(espnId));
}

/** Same search as the backtest, so live headlines read the way the model learned them. */
function headlines(name: string, openingDay: string, today: string): Promise<string[]> {
  const from = addDays(openingDay, -NEWS_WINDOW_DAYS);
  /** Exclusive, and never past the day before the opener, as in the backtest. */
  const until = today < openingDay ? addDays(today, 1) : openingDay;
  return cached("forecast_headlines", `${name}:${from}:${until}`, 20 * HOUR, async () => {
    const entries = await fetchFeed(googleNewsUrl(`"${name}" after:${from} before:${until}`), USER_AGENT);
    const [start, end] = [Date.parse(from), Date.parse(until)];
    return entries.filter((e) => e.publishedAt && e.publishedAt.getTime() >= start && e.publishedAt.getTime() < end).map((e) => e.title);
  });
}

async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
}

/** Before opening night this also runs one Google News search per player; after it, the preseason inputs are frozen. */
export async function liveSeason(today: string): Promise<LiveSeason> {
  const season = ESPN_SEASON;
  const [projectionHtml, adpHtml, current, prior, older, oldest, schedule, priorSchedule, days] = await Promise.all([
    page(FP_PROJECTIONS),
    page(FP_ADP),
    seasonPlayers(season, true),
    seasonPlayers(season - 1, true),
    seasonPlayers(season - 2, false),
    seasonPlayers(season - 3, false),
    teamGames(season),
    teamGames(season - 1),
    seasonDays(season),
  ]);
  const openingDay = days[0]?.date;
  if (!openingDay) throw new Error(`ESPN has no ${season} schedule yet`);

  const index = new PlayerIndex(current.map((p) => ({ key: p.espnId, name: p.name, team: p.team, player: p })));
  const marketRank = new Map<string, number>();
  parseAdp(adpHtml)
    .filter((row) => row.yahoo != null)
    .sort((a, b) => a.yahoo! - b.yahoo!)
    .forEach((row, i) => {
      const hit = index.find(row.name, row.team);
      if (hit && !marketRank.has(hit.key)) marketRank.set(hit.key, i + 1);
    });

  const seasons = [prior, older, oldest].map((list) => new Map(list.map((p) => [p.espnId, p])));
  const sets = (s: Record<string, number[]>) => Object.fromEntries(Object.entries(s).map(([t, p]) => [t, new Set(p)]));
  const before = sets(priorSchedule);
  const ftaRate = pooledFtaRate(prior);

  const matched: Array<{ player: EspnSeasonPlayer; projection: ReturnType<typeof parseProjections>[number] }> = [];
  const seen = new Set<string>();
  let unmatched = 0;
  for (const projection of parseProjections(projectionHtml, "totals")) {
    const hit = index.find(projection.name, projection.team);
    if (!hit) unmatched += 1;
    else if (!seen.has(hit.key)) {
      seen.add(hit.key);
      matched.push({ player: hit.player, projection });
    }
  }
  if (unmatched) log.info("forecast left projections without an ESPN player", { unmatched });

  const born = await inBatches(matched, LOOKUPS_AT_ONCE, ({ player }) => birthDate(player.espnId));
  const news = today < openingDay
    ? await inBatches(matched, 3, ({ player }) => headlines(player.name, openingDay, today).catch(() => null))
    : matched.map(() => null);

  const players = matched.map(({ player, projection }, i): LivePlayer => {
    const last = seasons[0]!.get(player.espnId);
    const ownRate = last?.season && last.season.perGame.FGA > 0 ? last.season.perGame.FTA / last.season.perGame.FGA : null;
    const priorTeam = teamPlaying(Object.keys(last?.games ?? {}).map(Number).sort((a, b) => b - a), before);
    return {
      positions: player.positions,
      games: player.games,
      input: {
        playerKey: `espn.${player.espnId}`,
        name: player.name,
        team: player.team,
        baseline: { perGame: withAttempts(projection, ownRate ?? ftaRate), gp: projection.gp },
        projectionRank: projection.rank,
        marketRank: marketRank.get(player.espnId) ?? null,
        birthDate: born[i] ?? null,
        teamChanged: Boolean(priorTeam && priorTeam !== player.team),
        priorGames: seasons.map((list) => list.get(player.espnId)?.season?.gp ?? null),
        headlines: news[i] ?? null,
      },
    };
  });

  return { season, openingDay, days, teamGames: schedule, players };
}
