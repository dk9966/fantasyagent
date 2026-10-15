import { cached, HOUR } from "../cache.js";
import { EMPTY_LINE, type StatLine } from "../draft/categories.js";
import { log } from "../log.js";
import { normalizeAbbr } from "../nba/schedule.js";
import type { ProjectionRow } from "./blend.js";

/** ESPN fantasy basketball season id: 2027 means the 2026-27 season. */
export const ESPN_SEASON = 2027;

export function konaUrl(season: number): string {
  return `https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/${season}/segments/0/leaguedefaults/1?view=kona_player_info`;
}

export type EspnProjection = {
  espnId: string;
  name: string;
  team: string;
  positions: string[];
  injuryStatus: string;
  adp: number | null;
  draftRank: number | null;
  projection: { perGame: StatLine; gp: number } | null;
  lastSeason: { perGame: StatLine; gp: number } | null;
};

/** ESPN stat ids to the canonical per-game line. */
const STAT_IDS: Record<string, keyof StatLine> = {
  "0": "PTS",
  "1": "BLK",
  "2": "STL",
  "3": "AST",
  "6": "REB",
  "11": "TO",
  "13": "FGM",
  "14": "FGA",
  "15": "FTM",
  "16": "FTA",
  "17": "3PM",
  "40": "MIN",
};
const GP_ID = "42";

export const PRO_TEAMS: Record<number, string> = {
  1: "ATL", 2: "BOS", 3: "NOP", 4: "CHI", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET", 9: "GSW", 10: "HOU",
  11: "IND", 12: "LAC", 13: "LAL", 14: "MIA", 15: "MIL", 16: "MIN", 17: "BKN", 18: "NYK", 19: "ORL", 20: "PHI",
  21: "PHX", 22: "POR", 23: "SAC", 24: "SAS", 25: "OKC", 26: "UTA", 27: "WAS", 28: "TOR", 29: "MEM", 30: "CHA",
};

export const SLOT_POSITIONS: Record<number, string> = { 0: "PG", 1: "SG", 2: "SF", 3: "PF", 4: "C" };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function lineFrom(stats: Record<string, unknown>): { perGame: StatLine; gp: number } | null {
  const gp = Number(stats[GP_ID]);
  if (!Number.isFinite(gp) || gp <= 0) return null;
  const perGame: StatLine = { ...EMPTY_LINE };
  for (const [id, key] of Object.entries(STAT_IDS)) {
    const value = Number(stats[id]);
    if (Number.isFinite(value)) perGame[key] = value;
  }
  return { perGame, gp };
}

export function parseKonaPlayers(json: unknown): EspnProjection[] {
  const players = isRecord(json) && Array.isArray(json.players) ? json.players : [];
  const out: EspnProjection[] = [];
  for (const entry of players) {
    const player = isRecord(entry) && isRecord(entry.player) ? entry.player : null;
    if (!player) continue;
    let projection: EspnProjection["projection"] = null;
    let lastSeason: EspnProjection["lastSeason"] = null;
    for (const split of Array.isArray(player.stats) ? player.stats : []) {
      if (!isRecord(split) || Number(split.statSplitTypeId) !== 0) continue;
      const stats = isRecord(split.averageStats) ? split.averageStats : {};
      const withGp = { ...stats, [GP_ID]: isRecord(split.stats) ? split.stats[GP_ID] : undefined };
      const season = Number(split.seasonId);
      const source = Number(split.statSourceId);
      if (source === 1 && season === ESPN_SEASON) projection = lineFrom(withGp);
      if (source === 0 && season === ESPN_SEASON - 1) lastSeason = lineFrom(withGp);
    }
    const ranks = isRecord(player.draftRanksByRankType) ? player.draftRanksByRankType : {};
    const standard = isRecord(ranks.STANDARD) ? Number(ranks.STANDARD.rank) : NaN;
    const ownership = isRecord(player.ownership) ? player.ownership : {};
    const adp = Number(ownership.averageDraftPosition);
    const slots = Array.isArray(player.eligibleSlots) ? player.eligibleSlots.map(Number) : [];
    out.push({
      espnId: String(player.id ?? ""),
      name: String(player.fullName ?? ""),
      team: normalizeAbbr(PRO_TEAMS[Number(player.proTeamId)] ?? ""),
      positions: slots.map((s) => SLOT_POSITIONS[s]).filter((p): p is string => Boolean(p)),
      injuryStatus: String(player.injuryStatus ?? "ACTIVE"),
      adp: Number.isFinite(adp) && adp > 0 ? adp : null,
      draftRank: Number.isFinite(standard) && standard > 0 ? standard : null,
      projection,
      lastSeason,
    });
  }
  return out;
}

async function fetchKona(limit: number): Promise<EspnProjection[]> {
  const filter = {
    players: {
      limit,
      offset: 0,
      sortDraftRanks: { sortPriority: 100, sortAsc: true, value: "STANDARD" },
      filterStatsForSourceIds: { value: [0, 1] },
      filterStatsForSplitTypeIds: { value: [0] },
    },
  };
  const res = await fetch(konaUrl(ESPN_SEASON), {
    headers: { Accept: "application/json", "x-fantasy-filter": JSON.stringify(filter) },
  });
  if (!res.ok) throw new Error(`ESPN projections failed (${res.status})`);
  const players = parseKonaPlayers(await res.json());
  if (!players.length) throw new Error("ESPN returned no players");
  return players;
}

function loadEspn(limit: number): Promise<EspnProjection[]> {
  return cached("espn_kona", String(limit), 6 * HOUR, () => fetchKona(limit));
}

/** Top `limit` players by ESPN standard draft rank. A failed fetch becomes an empty list so Yahoo joins can still save. */
export async function espnProjections(limit = 400): Promise<EspnProjection[]> {
  try {
    return await loadEspn(limit);
  } catch (error) {
    log.warn("espn projections fetch error", { error: String(error) });
    return [];
  }
}

/** Same pool, but a failure stays an error. The local draft has no Yahoo list to fall back on. */
export function requireEspnProjections(limit = 400): Promise<EspnProjection[]> {
  return loadEspn(limit);
}

/** ESPN identity becomes the board's player key. No Yahoo key involved. */
export function projectionRowsFromEspn(players: EspnProjection[]): ProjectionRow[] {
  return players
    .filter((player) => player.espnId && player.name)
    .map((player) => ({
      playerKey: `espn.${player.espnId}`,
      name: player.name,
      team: player.team,
      positions: player.positions,
      espnId: player.espnId,
      adp: player.adp,
      espnAdp: player.adp,
      yahooRank: null,
      espnRank: player.draftRank,
      injuryStatus: player.injuryStatus,
      projection: player.projection,
      lastSeason: player.lastSeason,
    }));
}
