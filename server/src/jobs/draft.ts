import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { drafts, playerProjections, teams } from "../db/schema.js";
import { isLocalTeam } from "../draft/local.js";
import { ensureDraft, syncFromYahoo } from "../draft/service.js";
import { refreshEspnProjections, refreshProjections } from "../projections/refresh.js";
import { loadTeam } from "./context.js";

export const PROJECTIONS_TTL_MS = 6 * 60 * 60 * 1000;
/** Keep syncing from three hours before the draft until an hour after it was due to start. */
const SYNC_BEFORE_MS = 3 * 60 * 60 * 1000;
const SYNC_AFTER_MS = 60 * 60 * 1000;

export async function runProjectionsRefresh(teamId: string): Promise<Record<string, unknown>> {
  const team = await db.select().from(teams).where(eq(teams.id, teamId)).then((rows) => rows[0]);
  if (!team) throw new Error(`Unknown team ${teamId}`);
  if (isLocalTeam(team)) {
    const players = await refreshEspnProjections(team.season);
    return { players, season: team.season };
  }
  const { yahoo } = await loadTeam(teamId);
  const players = await refreshProjections(yahoo, team.leagueKey, team.season);
  return { players, season: team.season };
}

export async function runDraftSync(teamId: string): Promise<Record<string, unknown>> {
  const { team, yahoo } = await loadTeam(teamId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  const draft = await ensureDraft(team, yahoo, settings);
  if (draft.mode !== "yahoo" || draft.status === "done") return { skipped: true, status: draft.status };
  const synced = await syncFromYahoo(draft, yahoo);
  return { status: synced.status };
}

/** Seasons whose stored projections are older than the TTL (or missing). */
export async function staleProjectionSeasons(seasons: string[], now = Date.now()): Promise<Set<string>> {
  if (!seasons.length) return new Set();
  const rows = await db
    .select({ season: playerProjections.season, updatedAt: sql<Date>`max(${playerProjections.updatedAt})` })
    .from(playerProjections)
    .groupBy(playerProjections.season);
  const freshest = new Map(rows.map((r) => [r.season, new Date(r.updatedAt).getTime()]));
  return new Set(seasons.filter((s) => now - (freshest.get(s) ?? 0) > PROJECTIONS_TTL_MS));
}

/** Teams whose Yahoo draft is close enough that we should be polling results. */
export async function teamsNearDraft(now = Date.now()): Promise<string[]> {
  const rows = await db
    .select({ teamId: drafts.teamId, draftTime: drafts.draftTime, status: drafts.status })
    .from(drafts)
    .innerJoin(teams, eq(teams.id, drafts.teamId))
    .where(and(eq(drafts.mode, "yahoo"), ne(drafts.status, "done"), isNotNull(drafts.draftTime)));
  return rows
    .filter((r) => {
      const t = r.draftTime!.getTime();
      return r.status === "live" || (now >= t - SYNC_BEFORE_MS && now <= t + SYNC_AFTER_MS);
    })
    .map((r) => r.teamId);
}
