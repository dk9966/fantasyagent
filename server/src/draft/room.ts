import { PlayerIndex } from "../intel/match.js";
import { normalizeName } from "../nba/espn.js";
import { normalizeAbbr } from "../nba/schedule.js";
import { collectionItems, flattenYahoo, num, text } from "../yahoo/parse.js";
import { YahooApiError } from "../yahoo/types.js";

const BASE = "https://pub-api-ro.fantasysports.yahoo.com/fantasy/v2";
/** Stored when a Yahoo name is not on our board. The clock still counts the pick. */
export const UNMATCHED_PREFIX = "yahoo:";

const namesByKey = new Map<string, { name: string; team: string }>();

export type RoomTeam = { teamId: string; name: string; draftPosition: number | null };

export type RoomPick = {
  pick: number;
  round: number;
  teamId: string;
  playerKey: string;
  name: string;
  team: string;
};

export type DraftRoom = {
  numTeams: number;
  rounds: number;
  /** predraft | draft | postdraft */
  status: string;
  teams: RoomTeam[];
  picks: RoomPick[];
};

export type PoolPlayer = { playerKey: string; name: string; team: string };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function leagueParts(json: unknown): unknown[] {
  const league = record(record(json)?.fantasy_content)?.league;
  return Array.isArray(league) ? league : [];
}

/** The draft client URL. The first number is the league, the second is your team. */
export function parseDraftLink(input: string): { leagueId: string; teamId: string } | null {
  const match = input.trim().match(/draftclient\/nba\/(\d+)\/(\d+)/i);
  if (!match?.[1] || !match[2]) return null;
  return { leagueId: match[1], teamId: match[2] };
}

function teamIdOf(teamKey: string): string {
  return teamKey.split(".").at(-1) ?? "";
}

/** League size, slots, and filled picks from the public draftresults and teams payloads. */
export function readRoom(
  draftJson: unknown,
  teamsJson: unknown,
  names: Map<string, { name: string; team: string }>,
): DraftRoom {
  const draftParts = leagueParts(draftJson);
  const meta = flattenYahoo(draftParts[0]);
  const results = record(flattenYahoo(draftParts[1]).draft_results);
  const numTeams = num(meta.num_teams) ?? 0;
  const slots = num(results?.count) ?? 0;
  if (numTeams < 2 || slots < numTeams || slots % numTeams !== 0) {
    throw new Error("Yahoo didn't return a full draft board for that room.");
  }

  const picks: RoomPick[] = [];
  for (const item of collectionItems(results)) {
    const row = flattenYahoo(record(item)?.draft_result ?? item);
    const pick = num(row.pick) ?? 0;
    const playerKey = text(row.player_key);
    if (pick < 1 || !playerKey) continue;
    const known = names.get(playerKey);
    picks.push({
      pick,
      round: num(row.round) ?? 0,
      teamId: teamIdOf(text(row.team_key)),
      playerKey,
      name: known?.name ?? "",
      team: known?.team ?? "",
    });
  }
  picks.sort((a, b) => a.pick - b.pick);

  const teams: RoomTeam[] = collectionItems(flattenYahoo(leagueParts(teamsJson)[1]).teams).flatMap((item) => {
    const row = flattenYahoo(record(item)?.team ?? item);
    const teamId = text(row.team_id);
    if (!teamId) return [];
    return [{ teamId, name: text(row.name), draftPosition: num(row.draft_position) }];
  });

  return {
    numTeams,
    rounds: slots / numTeams,
    status: text(meta.draft_status) || "draft",
    teams,
    picks,
  };
}

/** Yahoo's public player list. Names are nested one-key objects, same as the rest of their JSON. */
export function parseListedPlayers(json: unknown): Array<{ playerKey: string; name: string; team: string }> {
  const players = record(record(json)?.fantasy_content)?.players;
  return collectionItems(players).flatMap((item) => {
    const row = flattenYahoo(record(item)?.player ?? item);
    const playerKey = text(row.player_key);
    const name = text(row.name);
    if (!playerKey || !name) return [];
    return [{ playerKey, name, team: text(row.editorial_team_abbr) }];
  });
}

/**
 * Board player for a Yahoo name. Exact name first, then a unique shorter
 * first name with the same last name (Nic Claxton, Nicolas Claxton).
 */
export function matchRoomPlayer(pool: PoolPlayer[], name: string, team: string): string | null {
  if (!name) return null;
  const index = new PlayerIndex(pool.map((p) => ({ key: p.playerKey, name: p.name, team: p.team })));
  const exact = index.find(name, team);
  if (exact) return exact.key;

  const parts = normalizeName(name).split(" ");
  const first = parts[0];
  const last = parts.at(-1);
  if (!first || !last || first.length < 3) return null;
  const hits = pool.filter((p) => {
    const theirs = normalizeName(p.name).split(" ");
    const otherFirst = theirs[0];
    const otherLast = theirs.at(-1);
    if (!otherFirst || otherLast !== last) return false;
    const [shorter, longer] = first.length <= otherFirst.length ? [first, otherFirst] : [otherFirst, first];
    return shorter.length >= 3 && longer.startsWith(shorter);
  });
  if (hits.length === 1) return hits[0]!.playerKey;
  const abbr = normalizeAbbr(team);
  const onTeam = hits.filter((p) => normalizeAbbr(p.team) === abbr);
  return onTeam.length === 1 ? onTeam[0]!.playerKey : null;
}

/** Turn a stored `yahoo:Name` key back into a board key when the name is on the board. */
export function resolveStoredKey(playerKey: string, pool: Array<{ playerKey: string; name: string }>): string {
  if (!playerKey.startsWith(UNMATCHED_PREFIX)) return playerKey;
  const wanted = normalizeName(playerKey.slice(UNMATCHED_PREFIX.length));
  return pool.find((p) => normalizeName(p.name) === wanted)?.playerKey ?? playerKey;
}

/**
 * A room poll may delete a stored pick only when this read reaches at least as
 * far as the board we have. A shorter read is behind, and taking it would
 * rewind the list.
 */
export function roomPollPlan(
  existing: Array<{ pick: number; source: string }>,
  incomingPicks: number[],
): { behind: boolean; remove: number[] } {
  const incomingLast = incomingPicks.reduce((max, pick) => Math.max(max, pick), 0);
  const storedLast = existing.reduce((max, row) => Math.max(max, row.pick), 0);
  if (incomingLast < storedLast) return { behind: true, remove: [] };
  const have = new Set(incomingPicks);
  const remove = existing
    .filter((row) => !(row.source === "manual" && row.pick > incomingLast) && !have.has(row.pick))
    .map((row) => row.pick);
  return { behind: false, remove };
}

export function pickLabel(playerKey: string, boardName: string | undefined): string {
  if (boardName) return boardName;
  return playerKey.startsWith(UNMATCHED_PREFIX) ? playerKey.slice(UNMATCHED_PREFIX.length) : playerKey;
}

/** The open feed refused this league. A signed-in member can still read it. */
export class PrivateRoomError extends Error {
  constructor() {
    super(
      "That room is private. Sign in with the Yahoo account that's in the draft, open a board from Teams, and paste the link there.",
    );
    this.name = "PrivateRoomError";
  }
}

function yahooDescription(body: string): string {
  try {
    const json = JSON.parse(body) as { error?: { description?: string } };
    return json.error?.description ?? "";
  } catch {
    return "";
  }
}

/**
 * Yahoo's edge caches this feed for five minutes and ignores no-cache headers,
 * so live reads pass `fresh` to get a URL no edge has seen.
 */
async function getJson(path: string, fresh = false, attempt = 0): Promise<unknown> {
  const params = new URLSearchParams({ format: "json" });
  if (fresh) params.set("_", String(Date.now()));
  const joiner = path.includes("?") ? "&" : "?";
  const res = await fetch(`${BASE}/${path}${joiner}${params}`, { signal: AbortSignal.timeout(12_000) });
  const body = await res.text();
  if (!res.ok) {
    const description = yahooDescription(body);
    const temporary = /temporary/i.test(description);
    if (temporary && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      return getJson(path, fresh, attempt + 1);
    }
    if (res.status === 401 || res.status === 403) throw new PrivateRoomError();
    if (temporary) throw new Error("Yahoo couldn't load that room just now. Try the link again.");
    throw new Error(description || `Yahoo didn't return that room (${res.status}).`);
  }
  return JSON.parse(body) as unknown;
}

async function loadNames(keys: string[]): Promise<void> {
  const missing = keys.filter((key) => !namesByKey.has(key));
  for (let i = 0; i < missing.length; i += 25) {
    const chunk = missing.slice(i, i + 25);
    const listed = parseListedPlayers(await getJson(`players;player_keys=${chunk.join(",")}`));
    for (const player of listed) namesByKey.set(player.playerKey, { name: player.name, team: player.team });
  }
}

type RoomGet = (path: string) => Promise<unknown>;

/** Leagues the open feed refused. Later polls skip that 403 and read with the signed-in account. */
const privateLeagues = new Set<string>();

async function assemble(leagueId: string, get: RoomGet): Promise<DraftRoom> {
  const base = `league/nba.l.${leagueId}`;
  const [draftJson, teamsJson] = await Promise.all([get(`${base}/draftresults`), get(`${base}/teams`)]);
  const bare = readRoom(draftJson, teamsJson, new Map());
  await loadNames(bare.picks.map((p) => p.playerKey));
  return readRoom(draftJson, teamsJson, namesByKey);
}

function denied(error: unknown): boolean {
  return error instanceof YahooApiError && (error.status === 401 || error.status === 403);
}

/**
 * Live picks. Public rooms come from Yahoo's open feed. A private room is
 * read with the signed-in account, which has to be a member of that draft.
 * Names are cached; the pick list and draft order are not.
 */
export async function fetchDraftRoom(
  leagueId: string,
  opts: { privateGet?: RoomGet; publicGet?: RoomGet } = {},
): Promise<DraftRoom> {
  const publicGet = opts.publicGet ?? ((path: string) => getJson(path, true));
  const remember = opts.publicGet == null;
  if (!(remember && privateLeagues.has(leagueId))) {
    try {
      return await assemble(leagueId, publicGet);
    } catch (error) {
      if (!(error instanceof PrivateRoomError)) throw error;
      if (remember) privateLeagues.add(leagueId);
    }
  }
  if (!opts.privateGet) throw new PrivateRoomError();
  try {
    return await assemble(leagueId, opts.privateGet);
  } catch (error) {
    if (denied(error)) throw new Error("That room is private, and this Yahoo account isn't in it.");
    throw error;
  }
}
