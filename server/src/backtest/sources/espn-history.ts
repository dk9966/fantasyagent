/**
 * Past seasons from ESPN's fantasy API: season averages, ADP, and every
 * player-game box score. ESPN's stored projections for past seasons were
 * revised in-season, so they are never read here.
 */
import type { StatLine } from "../../draft/categories.js";
import { normalizeAbbr } from "../../nba/schedule.js";
import { isRecord, konaUrl, lineFrom, PRO_TEAMS, SLOT_POSITIONS } from "../../projections/espn.js";
import type { Season } from "../types.js";

export type EspnSeasonPlayer = {
  espnId: string;
  name: string;
  team: string;
  positions: string[];
  /** Raw ADP from ESPN's default leagues; null when effectively undrafted. */
  adp: number | null;
  season: { perGame: StatLine; gp: number } | null;
  games: Record<number, StatLine>;
};

/** ESPN scores a player missing from a draft near 140, so values this high carry no order. */
const UNDRAFTED_ADP = 139.5;
const SPLIT_SEASON = 0;
const SPLIT_GAME = 5;

async function kona(season: Season, splits: number[]): Promise<unknown> {
  const filter = {
    players: {
      limit: 1500,
      sortDraftRanks: { sortPriority: 100, sortAsc: true, value: "STANDARD" },
      filterStatsForSourceIds: { value: [0] },
      filterStatsForSplitTypeIds: { value: splits },
    },
  };
  const res = await fetch(konaUrl(season), {
    headers: { Accept: "application/json", "x-fantasy-filter": JSON.stringify(filter) },
  });
  if (!res.ok) throw new Error(`ESPN ${season} players failed (${res.status})`);
  return res.json();
}

export function parseSeasonPlayers(json: unknown, season: Season): EspnSeasonPlayer[] {
  const entries = isRecord(json) && Array.isArray(json.players) ? json.players : [];
  const out: EspnSeasonPlayer[] = [];
  for (const entry of entries) {
    const player = isRecord(entry) && isRecord(entry.player) ? entry.player : null;
    if (!player) continue;
    let line: EspnSeasonPlayer["season"] = null;
    const games: Record<number, StatLine> = {};
    for (const split of Array.isArray(player.stats) ? player.stats : []) {
      if (!isRecord(split) || Number(split.seasonId) !== season || Number(split.statSourceId) !== 0) continue;
      const stats = isRecord(split.stats) ? split.stats : {};
      const type = Number(split.statSplitTypeId);
      if (type === SPLIT_SEASON) {
        const averages = isRecord(split.averageStats) ? split.averageStats : {};
        line = lineFrom({ ...averages, "42": stats["42"] });
      } else if (type === SPLIT_GAME) {
        const game = lineFrom(stats);
        if (game) games[Number(split.scoringPeriodId)] = game.perGame;
      }
    }
    const ownership = isRecord(player.ownership) ? player.ownership : {};
    const adp = Number(ownership.averageDraftPosition);
    const slots = Array.isArray(player.eligibleSlots) ? player.eligibleSlots.map(Number) : [];
    out.push({
      espnId: String(player.id ?? ""),
      name: String(player.fullName ?? ""),
      team: normalizeAbbr(PRO_TEAMS[Number(player.proTeamId)] ?? ""),
      positions: slots.map((s) => SLOT_POSITIONS[s]).filter((p): p is string => Boolean(p)),
      adp: adp > 0 && adp < UNDRAFTED_ADP ? adp : null,
      season: line,
      games,
    });
  }
  return out.filter((p) => p.espnId && p.name);
}

/** Every player of `season`, with per-game box scores when `withGames`. */
export async function seasonPlayers(season: Season, withGames: boolean): Promise<EspnSeasonPlayer[]> {
  const splits = withGames ? [SPLIT_SEASON, SPLIT_GAME] : [SPLIT_SEASON];
  return parseSeasonPlayers(await kona(season, splits), season);
}

const EASTERN = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

export function parseSeasonDays(json: unknown): Array<{ period: number; date: string }> {
  const settings = isRecord(json) && isRecord(json.settings) ? json.settings : {};
  const days = new Map<number, string>();
  for (const team of Array.isArray(settings.proTeams) ? settings.proTeams : []) {
    const byPeriod = isRecord(team) && isRecord(team.proGamesByScoringPeriod) ? team.proGamesByScoringPeriod : {};
    for (const games of Object.values(byPeriod)) {
      for (const game of Array.isArray(games) ? games : []) {
        if (!isRecord(game)) continue;
        const period = Number(game.scoringPeriodId);
        if (!days.has(period)) days.set(period, EASTERN.format(new Date(Number(game.date))));
      }
    }
  }
  return [...days].map(([period, date]) => ({ period, date })).sort((a, b) => a.period - b.period);
}

/** Scoring periods each team played, in order. */
export function parseTeamGames(json: unknown): Record<string, number[]> {
  const settings = isRecord(json) && isRecord(json.settings) ? json.settings : {};
  const out: Record<string, number[]> = {};
  for (const team of Array.isArray(settings.proTeams) ? settings.proTeams : []) {
    const abbr = isRecord(team) ? PRO_TEAMS[Number(team.id)] : undefined;
    if (!abbr || !isRecord(team) || !isRecord(team.proGamesByScoringPeriod)) continue;
    out[normalizeAbbr(abbr)] = Object.keys(team.proGamesByScoringPeriod).map(Number).sort((a, b) => a - b);
  }
  return out;
}

async function schedule(season: Season): Promise<unknown> {
  const res = await fetch(`https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/${season}?view=proTeamSchedules_wl`);
  if (!res.ok) throw new Error(`ESPN ${season} schedule failed (${res.status})`);
  return res.json();
}

/** Scoring period to calendar date, from the pro schedule. */
export async function seasonDays(season: Season): Promise<Array<{ period: number; date: string }>> {
  return parseSeasonDays(await schedule(season));
}

export async function teamGames(season: Season): Promise<Record<string, number[]>> {
  return parseTeamGames(await schedule(season));
}
