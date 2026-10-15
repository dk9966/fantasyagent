import { cached, HOUR } from "../cache.js";
import { compactDate } from "../dates.js";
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

export function teamHasGame(
  editorialAbbr: string,
  playing: Set<string>,
  yahooSaysStarting: boolean | null,
): boolean {
  if (yahooSaysStarting != null) return true;
  if (!editorialAbbr || playing.size === 0) return yahooSaysStarting === true;
  return playing.has(normalizeAbbr(editorialAbbr));
}
