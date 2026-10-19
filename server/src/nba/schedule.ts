import { cached, HOUR } from "../cache.js";
import { compactDate, todayInNewYork } from "../dates.js";
import { log } from "../log.js";

const ALIASES: Record<string, string> = {
  PHO: "PHX",
  PHX: "PHX",
  UTA: "UTAH",
  UTAH: "UTAH",
  UTH: "UTAH",
  BRO: "BKN",
  BRK: "BKN",
  BKN: "BKN",
  GS: "GS",
  GSW: "GS",
  NO: "NO",
  NOP: "NO",
  NOR: "NO",
  NY: "NY",
  NYK: "NY",
  SA: "SA",
  SAS: "SA",
  WSH: "WSH",
  WAS: "WSH",
  CHA: "CHA",
  CHO: "CHA",
};

export function normalizeAbbr(abbr: string): string {
  const upper = abbr.trim().toUpperCase();
  return ALIASES[upper] || upper;
}

export async function nbaTeamsPlayingOn(isoDate: string): Promise<Set<string>> {
  const teams = await cached("espn_scoreboard", isoDate, HOUR, () => fetchTeamsPlaying(isoDate));
  return new Set(teams);
}

async function fetchTeamsPlaying(isoDate: string): Promise<string[]> {
  const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${compactDate(isoDate)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      log.warn("nba schedule fetch failed", { status: res.status, date: isoDate });
      return [];
    }
    const json = (await res.json()) as {
      events?: Array<{
        competitions?: Array<{
          competitors?: Array<{ team?: { abbreviation?: string } }>;
        }>;
      }>;
    };
    const teams = new Set<string>();
    for (const event of json.events ?? []) {
      for (const competition of event.competitions ?? []) {
        for (const competitor of competition.competitors ?? []) {
          const abbr = competitor.team?.abbreviation;
          if (abbr) teams.add(normalizeAbbr(abbr));
        }
      }
    }
    return [...teams];
  } catch (error) {
    log.warn("nba schedule fetch error", { error: String(error), date: isoDate });
    return [];
  }
}

export type SeasonGame = {
  id: string;
  /** Tip-off, ISO. */
  startsAt: string;
  home: string;
  away: string;
};

/** ESPN labels a season by the year it ends. October 2026 is the 2027 season. */
export function nbaSeasonYear(now = new Date()): number {
  const iso = todayInNewYork(now);
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  return month >= 9 ? year + 1 : year;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** One row per game. A game is listed under both teams; a tip still marked TBD is left out. */
export function parseSeasonSchedule(json: unknown): SeasonGame[] {
  const settings = isRecord(json) && isRecord(json.settings) ? json.settings : {};
  const teams = Array.isArray(settings.proTeams) ? settings.proTeams.filter(isRecord) : [];
  const abbrOf = new Map<number, string>();
  for (const team of teams) {
    const abbr = normalizeAbbr(String(team.abbrev ?? ""));
    if (abbr && abbr !== "FA") abbrOf.set(Number(team.id), abbr);
  }

  const byId = new Map<string, SeasonGame>();
  for (const team of teams) {
    const periods = isRecord(team.proGamesByScoringPeriod) ? team.proGamesByScoringPeriod : {};
    for (const games of Object.values(periods)) {
      for (const game of Array.isArray(games) ? games.filter(isRecord) : []) {
        const id = String(game.id ?? "");
        const starts = Number(game.date);
        if (!id || !Number.isFinite(starts) || game.startTimeTBD === true || byId.has(id)) continue;
        const home = abbrOf.get(Number(game.homeProTeamId));
        const away = abbrOf.get(Number(game.awayProTeamId));
        if (!home || !away) continue;
        byId.set(id, { id, startsAt: new Date(starts).toISOString(), home, away });
      }
    }
  }
  return [...byId.values()].sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0));
}

/** Earliest tip still ahead, or null when the schedule has nothing left. */
export function nextTip(games: SeasonGame[], now: number): number | null {
  let next: number | null = null;
  for (const game of games) {
    const t = Date.parse(game.startsAt);
    if (!Number.isFinite(t) || t <= now) continue;
    if (next == null || t < next) next = t;
  }
  return next;
}

/** Postponements and the NBA Cup games that get dates later. Often enough, and one request. */
const SCHEDULE_TTL = 6 * HOUR;
const SCHEDULE_URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons";
let scheduleFailedUntil = 0;

async function fetchSeason(year: number): Promise<SeasonGame[]> {
  const res = await fetch(`${SCHEDULE_URL}/${year}?view=proTeamSchedules_wl`);
  if (!res.ok) throw new Error(`NBA schedule ${year} failed (${res.status})`);
  const games = parseSeasonSchedule(await res.json());
  if (!games.length) throw new Error(`NBA schedule ${year} was empty`);
  log.info("nba schedule loaded", { season: year, games: games.length, first: games[0]!.startsAt, last: games.at(-1)!.startsAt });
  return games;
}

/**
 * Every game ESPN has published for this season, refreshed every six hours.
 * Null when the feed could not be read; the caller then falls back to today's scoreboard.
 */
export async function seasonSchedule(now = new Date()): Promise<SeasonGame[] | null> {
  const at = now.getTime();
  if (at < scheduleFailedUntil) return null;
  try {
    return await cached("nba_season", String(nbaSeasonYear(now)), SCHEDULE_TTL, () => fetchSeason(nbaSeasonYear(now)));
  } catch (error) {
    scheduleFailedUntil = at + HOUR;
    log.warn("nba schedule unavailable", { error: String(error) });
    return null;
  }
}

export function teamHasGame(
  editorialAbbr: string,
  playing: Set<string>,
  yahooSaysStarting: boolean | null,
): boolean {
  if (yahooSaysStarting != null) return true;
  if (!editorialAbbr || playing.size === 0) return yahooSaysStarting === true;
  return playing.has(normalizeAbbr(editorialAbbr));
}
