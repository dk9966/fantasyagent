/**
 * Download and assemble backtest seasons:
 *   pnpm --filter server backtest:fetch [--seasons 2022,2023]
 * Writes data/backtest/<season>/{preseason,actuals}.json and prints coverage.
 * Wayback pages are cached under data/backtest/raw because the archive rate-limits.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { poolSizeOf } from "../draft/board.js";
import type { StatLine } from "../draft/categories.js";
import { PlayerIndex } from "../intel/match.js";
import type { ProjectionRow } from "../projections/blend.js";
import { LEAGUE } from "./league.js";
import { SEASONS } from "./seasons.js";
import { fetchSnapshot, parseAdp, parseProjections, withAttempts, type ArchivedProjection } from "./sources/archive.js";
import { seasonDays, seasonPlayers, type EspnSeasonPlayer } from "./sources/espn-history.js";
import type { Actuals, Preseason, Season, Snapshot } from "./types.js";

export const DATA_DIR = new URL("../../data/backtest/", import.meta.url);
/** Top drafted players checked for an archived projection: the board's pool. */
const COVERAGE_TOP = poolSizeOf(LEAGUE.numTeams, LEAGUE.rounds);
/** FantasyPros spellings that differ from ESPN's in some seasons; the original is tried too. */
export const NAME_ALIASES: Record<string, string> = {
  "Enes Kanter": "Enes Freedom",
  "Nicolas Claxton": "Nic Claxton",
  "KJ Martin Jr.": "Kenyon Martin Jr.",
  "Ron Holland II": "Ronald Holland II",
};

export async function snapshotHtml(snapshot: Snapshot): Promise<string> {
  const file = new URL(`raw/${snapshot.capturedAt}-${snapshot.url.split("/").pop()}`, DATA_DIR);
  if (existsSync(file)) return readFile(file, "utf8");
  const html = await fetchSnapshot(snapshot);
  await mkdir(new URL("raw/", DATA_DIR), { recursive: true });
  await writeFile(file, html);
  return html;
}

/** League-wide FTA per FGA, for players with no prior season to read it from. */
export function pooledFtaRate(players: EspnSeasonPlayer[]): number {
  let fga = 0;
  let fta = 0;
  for (const p of players) {
    if (!p.season) continue;
    fga += p.season.perGame.FGA * p.season.gp;
    fta += p.season.perGame.FTA * p.season.gp;
  }
  return fga > 0 ? fta / fga : 0.25;
}

export async function assembleSeason(season: Season): Promise<{ preseason: Preseason; actuals: Actuals; unmatched: string[] }> {
  const source = SEASONS[season];
  if (!source) throw new Error(`No sources configured for season ${season}`);

  const [prior, current, days, projectionHtml] = await Promise.all([
    seasonPlayers(season - 1, false),
    seasonPlayers(season, true),
    seasonDays(season),
    snapshotHtml(source.projections),
  ]);
  const projections = parseProjections(projectionHtml, source.projections.kind);

  const priorById = new Map(prior.map((p) => [p.espnId, p]));
  const currentById = new Map(current.map((p) => [p.espnId, p]));
  const identities = [...new Set([...priorById.keys(), ...currentById.keys()])].map((id) => {
    const p = currentById.get(id) ?? priorById.get(id)!;
    return { key: id, name: p.name, team: p.team };
  });
  const index = new PlayerIndex(identities);
  const find = (name: string, team: string) => index.find(NAME_ALIASES[name] ?? name, team) ?? index.find(name, team);

  const unmatched: string[] = [];
  const projected = new Map<string, ArchivedProjection>();
  for (const p of projections) {
    const hit = find(p.name, p.team);
    if (!hit) unmatched.push(p.name);
    else if (!projected.has(hit.key)) projected.set(hit.key, p);
  }

  const adpById = new Map<string, number>();
  if (source.adp === "espn") {
    for (const p of current) if (p.adp != null) adpById.set(p.espnId, p.adp);
  } else {
    for (const row of parseAdp(await snapshotHtml(source.adp))) {
      const hit = find(row.name, row.team);
      if (hit && row.espn != null && !adpById.has(hit.key)) adpById.set(hit.key, row.espn);
    }
  }

  // The pool is built from what existed before the season (prior-season players plus
  // archived projections), never from who went on to play, so busts stay draftable.
  const poolIds = [...new Set([...prior.filter((p) => p.season).map((p) => p.espnId), ...projected.keys()])];
  const ftaRate = pooledFtaRate(prior);

  // Market rank: drafted players by ADP, then undrafted by projection rank, then the rest unranked.
  const marketOrder = [...poolIds].sort((a, b) => {
    const adpA = adpById.get(a) ?? Infinity;
    const adpB = adpById.get(b) ?? Infinity;
    if (adpA !== adpB) return adpA - adpB;
    return (projected.get(a)?.rank ?? Infinity) - (projected.get(b)?.rank ?? Infinity);
  });
  const rank = new Map<string, number>();
  marketOrder.forEach((id, i) => {
    if (adpById.has(id) || projected.has(id)) rank.set(id, i + 1);
  });

  const players: ProjectionRow[] = marketOrder.map((id) => {
    const before = priorById.get(id);
    const after = currentById.get(id);
    const identity = after ?? before!;
    const archived = projected.get(id);
    const ownRate = before?.season && before.season.perGame.FGA > 0 ? before.season.perGame.FTA / before.season.perGame.FGA : null;
    return {
      playerKey: `espn.${id}`,
      name: identity.name,
      team: identity.team,
      positions: after?.positions.length ? after.positions : (before?.positions ?? []),
      espnId: id,
      adp: rank.get(id) ?? null,
      espnAdp: adpById.get(id) ?? null,
      yahooRank: null,
      espnRank: null,
      injuryStatus: null,
      projection: archived ? { perGame: withAttempts(archived, ownRate ?? ftaRate), gp: archived.gp } : null,
      lastSeason: before?.season ?? null,
    };
  });

  const checked = marketOrder.filter((id) => adpById.has(id)).slice(0, COVERAGE_TOP);
  const games: Record<string, Record<number, StatLine>> = {};
  for (const id of poolIds) {
    const played = currentById.get(id)?.games;
    if (played && Object.keys(played).length) games[`espn.${id}`] = played;
  }

  return {
    preseason: {
      season,
      label: source.label,
      projections: source.projections,
      adp: source.adp,
      players,
      coverage: { checked: checked.length, projected: checked.filter((id) => projected.has(id)).length },
    },
    actuals: { season, days, games },
    unmatched,
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { seasons: { type: "string" } } });
  const seasons = values.seasons ? values.seasons.split(",").map(Number) : Object.keys(SEASONS).map(Number);
  for (const season of seasons) {
    const { preseason, actuals, unmatched } = await assembleSeason(season);
    const dir = new URL(`${season}/`, DATA_DIR);
    await mkdir(dir, { recursive: true });
    await writeFile(new URL("preseason.json", dir), JSON.stringify(preseason));
    await writeFile(new URL("actuals.json", dir), JSON.stringify(actuals));
    const { checked, projected } = preseason.coverage;
    console.log(
      `${preseason.label}: ${preseason.players.length} players, ${Object.keys(actuals.games).length} with games, ` +
        `coverage ${projected}/${checked} (${Math.round((100 * projected) / Math.max(1, checked))}%), ` +
        `unmatched projections: ${unmatched.length ? unmatched.join(", ") : "none"}`,
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
