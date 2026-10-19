import { EMPTY_LINE, type StatLine } from "../draft/categories.js";
import { isRecord } from "../projections/espn.js";
import { normalizeAbbr } from "../nba/schedule.js";

/**
 * Yahoo's public read API serves the same player pool, ADP, and season
 * projections as the draft room, without an app key. Yahoo labels a season by
 * the year it starts, so 2026 is 2026-27.
 */
const BASE = "https://pub-api-ro.fantasysports.yahoo.com/fantasy/v2/game/nba";
const PAGE = 25;
export const YAHOO_SEASON = 2026;

export type SeasonLine = { perGame: StatLine; gp: number };

export type YahooPlayer = {
  yahooId: string;
  name: string;
  team: string;
  positions: string[];
  status: string | null;
  injuryNote: string | null;
  adp: number | null;
  percentDrafted: number | null;
  /** Yahoo's preseason rank (its default draft-room order). */
  rank: number;
  projection: SeasonLine | null;
  lastSeason: SeasonLine | null;
};

/** Yahoo NBA stat ids (from game/nba/stat_categories) to the canonical line. MIN is not projected. */
const STAT_IDS: Partial<Record<string, keyof StatLine>> = {
  "2": "MIN",
  "3": "FGA",
  "4": "FGM",
  "6": "FTA",
  "7": "FTM",
  "10": "3PM",
  "12": "PTS",
  "15": "REB",
  "16": "AST",
  "17": "STL",
  "18": "BLK",
  "19": "TO",
};
const GP_ID = "0";

/** Yahoo returns each player as an array of single-key objects; flatten into one record. */
function flatten(parts: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const part of parts) {
    if (Array.isArray(part)) Object.assign(out, flatten(part));
    else if (isRecord(part)) Object.assign(out, part);
  }
  return out;
}

function playerEntries(json: unknown): Record<string, unknown>[] {
  const game = isRecord(json) && isRecord(json.fantasy_content) ? json.fantasy_content.game : null;
  const players = Array.isArray(game) && isRecord(game[1]) && isRecord(game[1].players) ? game[1].players : {};
  return Object.entries(players)
    .filter(([key]) => key !== "count")
    .map(([, value]) => (isRecord(value) && Array.isArray(value.player) ? flatten(value.player) : {}));
}

/** Season totals to a per-game line. Null when he has no games. */
export function seasonLine(block: unknown): SeasonLine | null {
  const stats = isRecord(block) && Array.isArray(block.stats) ? block.stats : [];
  const totals: Record<string, number> = {};
  for (const entry of stats) {
    const stat = isRecord(entry) && isRecord(entry.stat) ? entry.stat : null;
    const value = Number(stat?.value);
    if (stat && Number.isFinite(value)) totals[String(stat.stat_id)] = value;
  }
  const gp = totals[GP_ID] ?? 0;
  if (gp <= 0) return null;
  const perGame: StatLine = { ...EMPTY_LINE };
  for (const [id, key] of Object.entries(STAT_IDS)) {
    if (key && totals[id] !== undefined) perGame[key] = totals[id] / gp;
  }
  return { perGame, gp };
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

type Page = Record<string, unknown>[];

async function fetchPages(path: (start: number) => string): Promise<Page> {
  const out: Page = [];
  for (let start = 0; ; start += PAGE) {
    const res = await fetch(`${BASE}/${path(start)}?format=json`);
    if (!res.ok) throw new Error(`Yahoo players page ${start} failed (${res.status})`);
    const page = playerEntries(await res.json());
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

/** Every player Yahoo lists, in ADP order, with projections and last season's line. */
export async function fetchYahooPool(): Promise<YahooPlayer[]> {
  const [byAdp, last, ranked] = await Promise.all([
    fetchPages((s) => `players;start=${s};count=${PAGE};sort=DA_AP;out=draft_analysis/stats;type=season_projected`),
    fetchPages((s) => `players;start=${s};count=${PAGE};sort=DA_AP/stats;type=season;season=${YAHOO_SEASON - 1}`),
    fetchPages((s) => `players;start=${s};count=${PAGE};sort=OR`),
  ]);
  const lastById = new Map(last.map((e) => [String(e.player_id), seasonLine(e.player_stats)]));
  const rankById = new Map(ranked.map((e, i) => [String(e.player_id), i + 1]));

  return byAdp.map((entry) => {
    const id = String(entry.player_id);
    const name = isRecord(entry.name) ? String(entry.name.full ?? "") : "";
    const draft = Array.isArray(entry.draft_analysis) ? flatten(entry.draft_analysis) : {};
    const positions = Array.isArray(entry.eligible_positions)
      ? entry.eligible_positions.map((p) => (isRecord(p) ? String(p.position) : "")).filter((p) => p && p !== "Util" && p !== "IL")
      : [];
    return {
      yahooId: id,
      name,
      team: normalizeAbbr(String(entry.editorial_team_abbr ?? "")),
      positions,
      status: typeof entry.status === "string" ? entry.status : null,
      injuryNote: typeof entry.injury_note === "string" ? entry.injury_note : null,
      adp: numberOrNull(draft.average_pick),
      percentDrafted: numberOrNull(draft.percent_drafted),
      rank: rankById.get(id) ?? Number.MAX_SAFE_INTEGER,
      projection: seasonLine(entry.player_projected_stats),
      lastSeason: lastById.get(id) ?? null,
    };
  });
}
