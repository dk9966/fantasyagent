import { eq } from "drizzle-orm";
import { invalidate } from "../cache.js";
import { db } from "../db/index.js";
import { playerProjections } from "../db/schema.js";
import { PlayerIndex } from "../intel/match.js";
import { log } from "../log.js";
import { normalizeAbbr } from "../nba/schedule.js";
import type { YahooClient } from "../yahoo/client.js";
import type { DraftPoolPlayer } from "../yahoo/types.js";
import type { ProjectionRow } from "./blend.js";
import { espnProjections, projectionRowsFromEspn, requireEspnProjections, type EspnProjection } from "./espn.js";

/** How deep into Yahoo's preseason ranks to pull. 25 per page is the API max. */
const POOL_SIZE = 300;
const PAGE = 25;

async function yahooPool(yahoo: YahooClient, leagueKey: string): Promise<DraftPoolPlayer[]> {
  const out: DraftPoolPlayer[] = [];
  for (let start = 0; start < POOL_SIZE; start += PAGE) {
    const page = await yahoo.draftPool(leagueKey, { start, count: PAGE });
    out.push(...page);
    if (page.length < PAGE) break;
  }
  return out;
}

export function joinPool(pool: DraftPoolPlayer[], espn: EspnProjection[]): ProjectionRow[] {
  const index = new PlayerIndex(espn.map((e) => ({ key: e.espnId, name: e.name, team: e.team, row: e })));
  const rows: ProjectionRow[] = [];
  let unmatched = 0;
  pool.forEach((player, i) => {
    const hit = index.find(player.name, player.editorialTeamAbbr)?.row ?? null;
    if (!hit) unmatched += 1;
    rows.push({
      playerKey: player.playerKey,
      name: player.name,
      team: normalizeAbbr(player.editorialTeamAbbr),
      positions: player.eligiblePositions.filter((p) => p !== "Util" && p !== "UTIL"),
      espnId: hit?.espnId ?? null,
      adp: player.averagePick,
      espnAdp: hit?.adp ?? null,
      yahooRank: i + 1,
      espnRank: hit?.draftRank ?? null,
      injuryStatus: hit?.injuryStatus ?? player.status,
      projection: hit?.projection ?? null,
      lastSeason: hit?.lastSeason ?? null,
    });
  });
  if (unmatched) log.info("projection join left players without ESPN data", { unmatched, total: pool.length });
  return rows;
}

async function saveRows(season: string, rows: ProjectionRow[]): Promise<number> {
  const now = new Date();
  for (const row of rows) {
    await db
      .insert(playerProjections)
      .values({ season, ...row, updatedAt: now })
      .onConflictDoUpdate({
        target: [playerProjections.season, playerProjections.playerKey],
        set: { ...row, updatedAt: now },
      });
  }
  return rows.length;
}

/** Pull the league's draft pool and ESPN projections, join, and upsert. */
export async function refreshProjections(yahoo: YahooClient, leagueKey: string, season: string): Promise<number> {
  const [pool, espn] = await Promise.all([yahooPool(yahoo, leagueKey), espnProjections()]);
  return saveRows(season, joinPool(pool, espn));
}

/** Board for a draft that is not connected to Yahoo. Player keys are `espn.{id}`. */
export async function refreshEspnProjections(season: string): Promise<number> {
  let players: EspnProjection[] = [];
  try {
    players = await requireEspnProjections();
  } catch (error) {
    log.warn("espn pool unavailable", { error: String(error) });
  }
  if (!players.length) {
    await invalidate("espn_kona", "400");
    players = await requireEspnProjections();
  }
  const rows = projectionRowsFromEspn(players);
  if (!rows.length) throw new Error("ESPN did not return a player pool. Try again in a moment.");
  return saveRows(season, rows);
}

export async function loadProjections(season: string): Promise<ProjectionRow[]> {
  const rows = await db.select().from(playerProjections).where(eq(playerProjections.season, season));
  return rows.map((r) => ({
    playerKey: r.playerKey,
    name: r.name,
    team: r.team,
    positions: r.positions,
    espnId: r.espnId,
    adp: r.adp,
    espnAdp: r.espnAdp,
    yahooRank: r.yahooRank,
    espnRank: r.espnRank,
    injuryStatus: r.injuryStatus,
    projection: r.projection as ProjectionRow["projection"],
    lastSeason: r.lastSeason as ProjectionRow["lastSeason"],
  }));
}
