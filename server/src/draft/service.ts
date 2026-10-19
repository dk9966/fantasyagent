import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { cached, HOUR } from "../cache.js";
import { db } from "../db/index.js";
import { draftPicks, drafts, teams } from "../db/schema.js";
import { latestForecasts } from "../forecast/service.js";
import { loadAdjustments } from "../intel/adjustments.js";
import { intelFor, type IntelBullet } from "../intel/ingest.js";
import { rosterSizeOf } from "../lineup/solver.js";
import { blendProjection } from "../projections/blend.js";
import { loadProjections, refreshEspnProjections, refreshProjections } from "../projections/refresh.js";
import {
  fetchDraftRoom,
  matchRoomPlayer,
  parseDraftLink,
  pickLabel,
  resolveStoredKey,
  roomPollPlan,
  UNMATCHED_PREFIX,
  type DraftRoom,
  type PoolPlayer,
} from "./room.js";
import type { YahooClient } from "../yahoo/client.js";
import type { LeagueSettings } from "../yahoo/types.js";
import { runLatest, type Pending } from "./flight.js";
import { localSlotNames } from "./local.js";
import { buildBoard, type Board } from "./board.js";
import { COMMENTARY_LEAD_PICKS, ensureRecommendation, storedRecommendations, type StoredRecommendation } from "./commentary.js";
import { PLAYOFFS } from "../league.js";
import { scoringOf } from "./matchup.js";
import { nextPickForSlot, orderFromPicks, picksForSlot, roundOf, slotFromPicks, slotOfPick } from "./order.js";
import { recommend, type Recommendation } from "./recommend.js";
import { reviewDraft, type DraftReview } from "./review.js";

export type Team = typeof teams.$inferSelect;
export type Draft = typeof drafts.$inferSelect;
export type Pick = typeof draftPicks.$inferSelect;

function statusFromYahoo(draftStatus: string): Draft["status"] {
  if (draftStatus === "draft") return "live";
  if (draftStatus === "predraft") return "prep";
  return "done";
}

/** Load the team's draft session, creating it from league settings on first use. */
export async function ensureDraft(team: Team, yahoo: YahooClient | null, settings: LeagueSettings): Promise<Draft> {
  const existing = await db.select().from(drafts).where(eq(drafts.teamId, team.id)).then((rows) => rows[0]);
  if (existing?.mode === "practice") {
    await clearPicks(existing);
    return updateDraft(existing.id, {
      mode: yahoo ? "yahoo" : "manual",
      status: yahoo ? statusFromYahoo(settings.draftStatus) : "live",
      lastSyncAt: null,
    });
  }
  if (existing) return existing;
  const meta = yahoo ? await yahoo.teamMeta(team.teamKey) : null;
  const [created] = await db
    .insert(drafts)
    .values({
      teamId: team.id,
      leagueKey: team.leagueKey,
      status: yahoo ? statusFromYahoo(settings.draftStatus) : "live",
      mode: yahoo ? "yahoo" : "manual",
      draftPosition: meta?.draftPosition ?? null,
      numTeams: settings.numTeams ?? 12,
      rosterSize: rosterSizeOf(settings.rosterPositions),
      pickSeconds: settings.draftPickSeconds,
      draftTime: settings.draftTime,
    })
    .returning();
  return created!;
}

export async function updateDraft(id: string, patch: Partial<Draft>): Promise<Draft> {
  const [row] = await db
    .update(drafts)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(drafts.id, id))
    .returning();
  return row!;
}

export function loadPicks(draftId: string): Promise<Pick[]> {
  return db.select().from(draftPicks).where(eq(draftPicks.draftId, draftId)).orderBy(draftPicks.pick);
}

async function upsertPick(draftId: string, pick: Omit<Pick, "id" | "draftId" | "createdAt">): Promise<void> {
  await db
    .insert(draftPicks)
    .values({ draftId, ...pick })
    .onConflictDoUpdate({
      target: [draftPicks.draftId, draftPicks.pick],
      set: { teamKey: pick.teamKey, playerKey: pick.playerKey, round: pick.round, source: pick.source },
    });
}

/** Pull Yahoo's draft results into our picks. Cheap enough to run on every state poll while live. */
export async function syncFromYahoo(draft: Draft, yahoo: YahooClient): Promise<Draft> {
  const results = await yahoo.draftResults(draft.leagueKey);
  for (const p of results.picks) {
    await upsertPick(draft.id, { pick: p.pick, round: p.round, teamKey: p.teamKey, playerKey: p.playerKey, source: "yahoo" });
  }
  const status = results.draftStatus ? statusFromYahoo(results.draftStatus) : draft.status;
  return updateDraft(draft.id, { status, lastSyncAt: new Date() });
}

export async function markPick(draft: Draft, team: Team, opts: { playerKey: string; teamKey?: string; source: "manual" }): Promise<void> {
  const picks = await loadPicks(draft.id);
  if (picks.some((p) => p.playerKey === opts.playerKey)) throw new Error("That player is already off the board");
  const pick = (picks.at(-1)?.pick ?? 0) + 1;
  const slot = slotOfPick(pick, draft.numTeams);
  const order = orderFromPicks(picks, draft.numTeams);
  const teamKey =
    opts.teamKey ??
    order?.[slot - 1] ??
    (draft.draftPosition === slot ? team.teamKey : `${draft.leagueKey}.slot.${slot}`);
  await upsertPick(draft.id, { pick, round: roundOf(pick, draft.numTeams), teamKey, playerKey: opts.playerKey, source: opts.source });
}

export async function undoLastPick(draft: Draft): Promise<void> {
  const last = (await loadPicks(draft.id)).at(-1);
  if (!last || last.source === "yahoo" || last.source === "room") return;
  await db.delete(draftPicks).where(and(eq(draftPicks.draftId, draft.id), eq(draftPicks.pick, last.pick)));
}

export async function clearPicks(draft: Draft): Promise<void> {
  await db.delete(draftPicks).where(eq(draftPicks.draftId, draft.id));
}

async function projectionPool(team: Team): Promise<PoolPlayer[]> {
  let rows = await loadProjections(team.season);
  if (!rows.length) {
    await refreshEspnProjections(team.season);
    rows = await loadProjections(team.season);
  }
  return rows.map((row) => ({ playerKey: row.playerKey, name: row.name, team: row.team }));
}

function roomStatus(status: string): Draft["status"] {
  return status === "postdraft" ? "done" : "live";
}

function seatOf(room: DraftRoom, teamId: string): number {
  const seat = room.teams.find((t) => t.teamId === teamId);
  if (!seat) throw new Error("That team isn't in this room.");
  if (!seat.draftPosition) throw new Error("Yahoo hasn't drawn the draft order yet.");
  return seat.draftPosition;
}

/**
 * Write the room onto the board. A fresh link replaces every pick. A later
 * poll keeps a pick you made here that Yahoo has not recorded yet, and a
 * short read does not rewind picks we already stored.
 */
async function applyRoom(draft: Draft, team: Team, room: DraftRoom, replace: boolean): Promise<string[]> {
  const pool = await projectionPool(team);
  const existing = replace ? [] : await loadPicks(draft.id);
  const plan = roomPollPlan(
    existing,
    room.picks.map((pick) => pick.pick),
  );
  if (plan.behind) return [];
  if (replace) await clearPicks(draft);

  for (const pick of plan.remove) {
    await db.delete(draftPicks).where(and(eq(draftPicks.draftId, draft.id), eq(draftPicks.pick, pick)));
  }

  const unmatched: string[] = [];
  for (const pick of room.picks) {
    const matched = matchRoomPlayer(pool, pick.name, pick.team);
    const label = pick.name || pick.playerKey;
    if (!matched) unmatched.push(label);
    const teamKey =
      pick.teamId === draft.roomTeamId ? team.teamKey : `${draft.leagueKey}.slot.${slotOfPick(pick.pick, room.numTeams)}`;
    await upsertPick(draft.id, {
      pick: pick.pick,
      round: pick.round || roundOf(pick.pick, room.numTeams),
      teamKey,
      playerKey: matched ?? `${UNMATCHED_PREFIX}${label}`,
      source: "room",
    });
  }
  return unmatched;
}

function privateGet(yahoo: YahooClient | null): ((path: string) => Promise<unknown>) | undefined {
  if (!yahoo) return undefined;
  return (path) => yahoo.read(path);
}

/** Paste a draft-client link. The next open slot is yours when it is your seat. */
export async function followRoom(
  draft: Draft,
  team: Team,
  url: string,
  yahoo: YahooClient | null = null,
): Promise<{ picks: number; unmatched: string[] }> {
  const parsed = parseDraftLink(url);
  if (!parsed) throw new Error("Paste a Yahoo draft link. It looks like …/draftclient/nba/123456/4.");
  const room = await fetchDraftRoom(parsed.leagueId, { privateGet: privateGet(yahoo) });
  const draftPosition = seatOf(room, parsed.teamId);
  const linked = await updateDraft(draft.id, {
    roomLeagueId: parsed.leagueId,
    roomTeamId: parsed.teamId,
    numTeams: room.numTeams,
    rosterSize: room.rounds,
    draftPosition,
    status: roomStatus(room.status),
    mode: "manual",
    lastSyncAt: null,
  });
  const unmatched = await applyRoom(linked, team, room, true);
  const picks = await loadPicks(linked.id);
  await updateDraft(linked.id, { lastSyncAt: new Date() });
  return { picks: picks.length, unmatched };
}

const roomSyncs = new Map<string, Pending<Draft>>();

/** Pull new picks for a room this board is already following. One sync at a time, so an older read cannot land last. */
export function refreshRoom(draft: Draft, team: Team, yahoo: YahooClient | null = null): Promise<Draft> {
  if (!draft.roomLeagueId || !draft.roomTeamId) return Promise.resolve(draft);
  return runLatest(roomSyncs, draft.id, () => syncRoom(draft, team, yahoo));
}

async function syncRoom(draft: Draft, team: Team, yahoo: YahooClient | null): Promise<Draft> {
  if (!draft.roomLeagueId || !draft.roomTeamId) return draft;
  const room = await fetchDraftRoom(draft.roomLeagueId, { privateGet: privateGet(yahoo) });
  const existing = await loadPicks(draft.id);
  const plan = roomPollPlan(
    existing,
    room.picks.map((pick) => pick.pick),
  );
  if (plan.behind) return updateDraft(draft.id, { lastSyncAt: new Date() });
  const draftPosition = seatOf(room, draft.roomTeamId);
  const current = await updateDraft(draft.id, {
    numTeams: room.numTeams,
    rosterSize: room.rounds,
    draftPosition,
    status: roomStatus(room.status),
  });
  await applyRoom(current, team, room, false);
  return updateDraft(current.id, { lastSyncAt: new Date() });
}

export async function unlinkRoom(draft: Draft): Promise<Draft> {
  return updateDraft(draft.id, { roomLeagueId: null, roomTeamId: null });
}

async function projectedBoard(team: Team, yahoo: YahooClient | null, settings: LeagueSettings, draft: Draft): Promise<Board> {
  let rows = await loadProjections(team.season);
  if (!rows.length) {
    if (yahoo) await refreshProjections(yahoo, team.leagueKey, team.season);
    else await refreshEspnProjections(team.season);
    rows = await loadProjections(team.season);
  }
  const [adjustments, forecasts] = await Promise.all([loadAdjustments(), latestForecasts().catch(() => null)]);
  const projected = rows.map((row) => blendProjection(row, adjustments.get(row.playerKey)));
  // Forecasts key players by ESPN id; the board keys them by Yahoo's.
  const ageByEspn = new Map((forecasts?.players ?? []).filter((f) => f.age != null).map((f) => [f.playerKey.replace(/^espn\./, ""), f.age!]));
  const ages = new Map(rows.flatMap((row) => (row.espnId && ageByEspn.has(row.espnId) ? [[row.playerKey, ageByEspn.get(row.espnId)!]] : [])));
  return buildBoard({
    projected,
    categoryNames: settings.statCategories.map((s) => s.displayName),
    numTeams: draft.numTeams,
    rosterSize: draft.rosterSize,
    ages,
  });
}

export type DraftState = {
  draft: Draft;
  totalPicks: number;
  currentPick: number;
  round: number;
  onTheClock: "us" | "them" | "done";
  ourSlot: number | null;
  ourPicks: number[];
  ourNextPick: number | null;
  picks: Array<Pick & { name: string; team: string; positions: string[]; isOurs: boolean; slot: number }>;
  /** Players still on the board, in market order, for the live search box. */
  available: Array<{
    playerKey: string;
    name: string;
    team: string;
    positions: string[];
    adp: number | null;
    injuryStatus: string | null;
  }>;
  /** Slot that owns `currentPick`, or null when the draft is over. */
  clockSlot: number | null;
  /** Team names by draft slot, for slots that have picked. */
  slotNames: Record<number, string>;
  roster: Board["players"];
  recommendation: Recommendation;
  categories: Board["categories"];
  boardHash: string;
  /** Latest news facts for the candidates shown and our roster, by player key. */
  intel: Record<string, IntelBullet[]>;
  /** Model commentary on our upcoming pick; null until we are close or when no model is configured. */
  commentary: StoredRecommendation | null;
  review: DraftReview | null;
};

export async function draftState(
  team: Team,
  yahoo: YahooClient | null,
  settings: LeagueSettings,
  opts: { limit?: number; poll?: boolean; roomAuth?: YahooClient | null } = {},
): Promise<DraftState> {
  let draft = await ensureDraft(team, yahoo, settings);
  // A manual poll skips the 8s quiet period and still runs after the draft looks finished.
  const poll = opts.poll === true;
  const open = poll || draft.status !== "done";
  const due = poll || !draft.lastSyncAt || Date.now() - draft.lastSyncAt.getTime() > 8_000;
  if (draft.roomLeagueId && open && due) {
    try {
      draft = await refreshRoom(draft, team, opts.roomAuth ?? null);
    } catch (error) {
      // A missed background poll must not blank the board. A click should say what failed.
      if (poll) throw error;
    }
  } else if (yahoo && draft.mode === "yahoo" && open && due) {
    try {
      draft = await syncFromYahoo(draft, yahoo);
    } catch (error) {
      if (poll) throw error;
    }
  }

  const [board, storedPicks] = await Promise.all([projectedBoard(team, yahoo, settings, draft), loadPicks(draft.id)]);
  const picks = storedPicks.map((p) => ({ ...p, playerKey: resolveStoredKey(p.playerKey, board.players) }));
  const byKey = new Map(board.players.map((p) => [p.playerKey, p]));
  const totalPicks = draft.numTeams * draft.rosterSize;
  const currentPick = (picks.at(-1)?.pick ?? 0) + 1;
  const round = Math.min(draft.rosterSize, roundOf(currentPick, draft.numTeams));

  const ourSlot = draft.draftPosition ?? slotFromPicks(picks, team.teamKey, draft.numTeams);
  const ourPicks = ourSlot ? picksForSlot(ourSlot, draft.numTeams, draft.rosterSize) : [];
  const pickIsOurs = (p: Pick) =>
    p.teamKey === team.teamKey ||
    (draft.mode === "manual" && ourSlot != null && slotOfPick(p.pick, draft.numTeams) === ourSlot);
  const ourKeys = new Set(picks.filter(pickIsOurs).map((p) => p.playerKey));
  const taken = new Set(picks.map((p) => p.playerKey));
  const remainingPicks = ourPicks.filter((p) => p >= currentPick);

  const recommendation = recommend({
    board,
    picks,
    ourPlayerKeys: ourKeys,
    rosterPositions: settings.rosterPositions,
    numTeams: draft.numTeams,
    rosterSize: draft.rosterSize,
    scoring: scoringOf(settings.scoringType),
    playoff: scoringOf(settings.scoringType) === "categories" ? PLAYOFFS : null,
    currentPick,
    round,
    remainingPicks: remainingPicks.length ? remainingPicks : [currentPick],
    limit: opts.limit ?? 12,
  });

  const onTheClock: DraftState["onTheClock"] =
    currentPick > totalPicks ? "done" : ourSlot != null && slotOfPick(currentPick, draft.numTeams) === ourSlot ? "us" : "them";

  const boardHash = createHash("sha1")
    .update([...taken].sort().join(","))
    .digest("hex")
    .slice(0, 16);

  const intelKeys = [...recommendation.candidates.slice(0, 12).map((c) => c.player.playerKey), ...ourKeys];
  const intel = Object.fromEntries(await intelFor(intelKeys));

  const roster = board.players.filter((p) => ourKeys.has(p.playerKey));
  const ourNextPick = ourSlot ? nextPickForSlot(ourSlot, draft.numTeams, draft.rosterSize, currentPick - 1) : null;
  const close = ourNextPick != null && onTheClock !== "done" && ourNextPick - currentPick <= COMMENTARY_LEAD_PICKS;
  const commentary = close
    ? await ensureRecommendation({
        draftId: draft.id,
        pick: ourNextPick,
        boardHash,
        recommendation,
        roster,
        categories: board.categories,
        intel,
      })
    : null;

  const teamNames = yahoo
    ? await leagueTeamNames(yahoo, team.leagueKey)
    : localSlotNames(team.teamKey, draft.leagueKey, draft.numTeams);
  const slotNames: Record<number, string> = {};
  for (const p of picks) {
    const slot = slotOfPick(p.pick, draft.numTeams);
    slotNames[slot] ??= teamNames.get(p.teamKey) ?? `Slot ${slot}`;
  }

  let review: DraftReview | null = null;
  if (onTheClock === "done" || draft.status === "done") {
    review = reviewDraft({
      picks,
      players: byKey,
      ourTeamKey: team.teamKey,
      teamNames,
      categories: board.categories,
      rosterSize: draft.rosterSize,
      scoring: scoringOf(settings.scoringType),
      recommendations: await storedRecommendations(draft.id),
    });
    if (draft.status !== "done") draft = await updateDraft(draft.id, { status: "done" });
  }

  return {
    intel,
    commentary,
    review,
    draft,
    totalPicks,
    currentPick,
    round,
    onTheClock,
    ourSlot,
    ourPicks,
    ourNextPick,
    picks: picks.map((p) => {
      const player = byKey.get(p.playerKey);
      return {
        ...p,
        name: pickLabel(p.playerKey, player?.name),
        team: player?.team ?? "",
        positions: player?.positions ?? [],
        isOurs: pickIsOurs(p),
        slot: slotOfPick(p.pick, draft.numTeams),
      };
    }),
    available: board.players
      .filter((p) => !taken.has(p.playerKey))
      .map((p) => ({
        playerKey: p.playerKey,
        name: p.name,
        team: p.team,
        positions: p.positions,
        adp: p.adp,
        injuryStatus: p.injuryStatus,
      })),
    clockSlot: currentPick > totalPicks ? null : slotOfPick(currentPick, draft.numTeams),
    slotNames,
    roster,
    recommendation,
    categories: board.categories,
    boardHash,
  };
}

/** Team names for the review; cached because Yahoo's team list does not change during a draft. */
function leagueTeamNames(yahoo: YahooClient, leagueKey: string): Promise<Map<string, string>> {
  return cached("yahoo_league_teams", leagueKey, HOUR, async () => {
    try {
      return Object.fromEntries((await yahoo.leagueTeams(leagueKey)).map((t) => [t.teamKey, t.name]));
    } catch {
      return {} as Record<string, string>;
    }
  }).then((obj) => new Map(Object.entries(obj)));
}

export { projectedBoard };
