import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { YahooNotConnectedError, yahooForUser } from "../auth/yahoo-client.js";
import type { AppEnv } from "../auth/session.js";
import { db } from "../db/index.js";
import { drafts } from "../db/schema.js";
import { isLocalTeam, localSettings } from "../draft/local.js";
import {
  clearPicks,
  draftState,
  ensureDraft,
  followRoom,
  loadPicks,
  markPick,
  undoLastPick,
  unlinkRoom,
  updateDraft,
  type Team,
} from "../draft/service.js";
import { writeDraftPlan } from "../draft/plan.js";
import { intelFor, recentIntel, runIntelIngest } from "../intel/ingest.js";
import { refreshEspnProjections, refreshProjections } from "../projections/refresh.js";
import type { YahooClient } from "../yahoo/client.js";
import type { LeagueSettings } from "../yahoo/types.js";
import { ownedTeam } from "./owned.js";

export const draftRoutes = new Hono<AppEnv>();

type Ctx = { team: Team; yahoo: YahooClient | null; settings: LeagueSettings };

/** The account that can read a private room. A local board has no league client, but the user may still be signed in to Yahoo. */
async function roomAuth(userId: string, leagueYahoo: YahooClient | null): Promise<YahooClient | null> {
  if (leagueYahoo) return leagueYahoo;
  try {
    return await yahooForUser(userId);
  } catch (error) {
    if (error instanceof YahooNotConnectedError) return null;
    throw error;
  }
}

async function context(userId: string, teamId: string): Promise<Ctx | null> {
  const team = await ownedTeam(userId, teamId);
  if (!team) return null;
  if (isLocalTeam(team)) {
    const draft = await db.select().from(drafts).where(eq(drafts.teamId, team.id)).then((rows) => rows[0]);
    return { team, yahoo: null, settings: localSettings(draft?.numTeams) };
  }
  const yahoo = await yahooForUser(team.userId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  return { team, yahoo, settings };
}

draftRoutes.get("/teams/:id/draft", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  try {
    const state = await draftState(ctx.team, ctx.yahoo, ctx.settings, {
      limit: c.req.query("full") ? Number.POSITIVE_INFINITY : 12,
      poll: c.req.query("poll") === "1",
      roomAuth: await roomAuth(c.get("userId"), ctx.yahoo),
    });
    return c.json(state);
  } catch (error) {
    if (c.req.query("poll") !== "1") throw error;
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

draftRoutes.post("/teams/:id/draft/refresh", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  try {
    const count = ctx.yahoo
      ? await refreshProjections(ctx.yahoo, ctx.team.leagueKey, ctx.team.season)
      : await refreshEspnProjections(ctx.team.season);
    return c.json({ ok: true, players: count });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

draftRoutes.patch("/teams/:id/draft", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  const body = await c.req.json<{
    draftPosition?: number | null;
    numTeams?: number;
    rosterSize?: number;
  }>();
  const patch: Parameters<typeof updateDraft>[1] = {};
  const changingSetup = "numTeams" in body || "rosterSize" in body || "draftPosition" in body;
  if (changingSetup && draft.roomLeagueId) {
    return c.json({ error: "The room sets teams, rounds, and your slot. Stop following to change them." }, 400);
  }
  const started = changingSetup && (await loadPicks(draft.id)).length > 0;
  if (started && ("numTeams" in body || "rosterSize" in body)) {
    return c.json({ error: "League size is locked once the draft has picks" }, 400);
  }
  if (started && "draftPosition" in body) {
    return c.json({ error: "Your slot is locked once the draft has picks" }, 400);
  }
  if ("numTeams" in body || "rosterSize" in body) {
    if ("numTeams" in body) {
      const numTeams = body.numTeams;
      if (numTeams == null || !Number.isInteger(numTeams) || numTeams < 4 || numTeams > 20) {
        return c.json({ error: "numTeams must be 4..20" }, 400);
      }
      patch.numTeams = numTeams;
      if (draft.draftPosition != null && draft.draftPosition > numTeams) patch.draftPosition = null;
    }
    if ("rosterSize" in body) {
      const rosterSize = body.rosterSize;
      if (rosterSize == null || !Number.isInteger(rosterSize) || rosterSize < 8 || rosterSize > 20) {
        return c.json({ error: "rosterSize must be 8..20" }, 400);
      }
      patch.rosterSize = rosterSize;
    }
  }
  const numTeams = patch.numTeams ?? draft.numTeams;
  if ("draftPosition" in body) {
    const slot = body.draftPosition;
    if (slot != null && (!Number.isInteger(slot) || slot < 1 || slot > numTeams)) {
      return c.json({ error: `draftPosition must be 1..${numTeams}` }, 400);
    }
    patch.draftPosition = slot ?? null;
  }
  const updated = await updateDraft(draft.id, patch);
  return c.json({ draft: updated });
});

/** Follow a Yahoo draft room. The link's team is your seat; filled picks land on the board. */
draftRoutes.post("/teams/:id/draft/room", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  if (!isLocalTeam(ctx.team)) return c.json({ error: "This board already follows a Yahoo league." }, 400);
  const body = await c.req.json<{ url?: string }>().catch(() => ({}) as { url?: string });
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  try {
    return c.json(await followRoom(draft, ctx.team, body.url ?? "", await roomAuth(c.get("userId"), ctx.yahoo)));
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

/** Keep the picks, stop polling the room. */
draftRoutes.delete("/teams/:id/draft/room", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  await unlinkRoom(draft);
  return c.json({ ok: true });
});

draftRoutes.post("/teams/:id/draft/picks", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  const body = await c.req.json<{ playerKey: string; teamKey?: string }>();
  if (!body.playerKey) return c.json({ error: "playerKey required" }, 400);
  try {
    await markPick(draft, ctx.team, {
      playerKey: body.playerKey,
      teamKey: body.teamKey,
      source: "manual",
    });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
  return c.json({ ok: true });
});

draftRoutes.post("/teams/:id/draft/picks/undo", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  await undoLastPick(draft);
  return c.json({ ok: true });
});

/** Prep-mode plan for our slot. One larger-model call; manual refresh only. */
draftRoutes.post("/teams/:id/draft/plan", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  try {
    return c.json({ plan: await writeDraftPlan(ctx.team, ctx.yahoo, ctx.settings) });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

draftRoutes.get("/intel/recent", async (c) => {
  const limit = Math.min(100, Number(c.req.query("limit")) || 30);
  return c.json({ facts: await recentIntel(limit) });
});

draftRoutes.get("/intel/player/:playerKey", async (c) => {
  const key = c.req.param("playerKey");
  const facts = await intelFor([key], 25);
  return c.json({ facts: facts.get(key) ?? [] });
});

/** Manual pull, for checking sources without waiting on the scheduler. */
draftRoutes.post("/intel/run", async (c) => {
  return c.json(await runIntelIngest());
});

/** Drop every pick and start the board over. A Yahoo league goes back to following Yahoo. */
draftRoutes.post("/teams/:id/draft/reset", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  await clearPicks(draft);
  const local = isLocalTeam(ctx.team);
  await updateDraft(draft.id, {
    mode: local ? "manual" : "yahoo",
    status: local ? "live" : "prep",
    lastSyncAt: null,
    roomLeagueId: null,
    roomTeamId: null,
  });
  return c.json({ ok: true });
});
