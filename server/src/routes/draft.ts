import { Hono } from "hono";
import { yahooForUser } from "../auth/yahoo-client.js";
import type { AppEnv } from "../auth/session.js";
import { audit } from "../audit.js";
import {
  clearPicks,
  draftState,
  ensureDraft,
  markPick,
  practiceUntilOurTurn,
  projectedBoard,
  undoLastPick,
  updateDraft,
  type Team,
} from "../draft/service.js";
import { writeDraftPlan } from "../draft/plan.js";
import { intelFor, recentIntel, runIntelIngest } from "../intel/ingest.js";
import { refreshProjections } from "../projections/refresh.js";
import type { YahooClient } from "../yahoo/client.js";
import type { LeagueSettings } from "../yahoo/types.js";
import { ownedTeam } from "./owned.js";

export const draftRoutes = new Hono<AppEnv>();

type Ctx = { team: Team; yahoo: YahooClient; settings: LeagueSettings };

async function context(userId: string, teamId: string): Promise<Ctx | null> {
  const team = await ownedTeam(userId, teamId);
  if (!team) return null;
  const yahoo = await yahooForUser(team.userId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  return { team, yahoo, settings };
}

draftRoutes.get("/teams/:id/draft", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const state = await draftState(ctx.team, ctx.yahoo, ctx.settings, {
    limit: c.req.query("full") ? Number.POSITIVE_INFINITY : 12,
  });
  return c.json(state);
});

draftRoutes.post("/teams/:id/draft/refresh", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const count = await refreshProjections(ctx.yahoo, ctx.team.leagueKey, ctx.team.season);
  return c.json({ ok: true, players: count });
});

draftRoutes.patch("/teams/:id/draft", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  const body = await c.req.json<{ draftPosition?: number | null; committedBuild?: string | null }>();
  const patch: Parameters<typeof updateDraft>[1] = {};
  if ("draftPosition" in body) {
    const slot = body.draftPosition;
    if (slot != null && (!Number.isInteger(slot) || slot < 1 || slot > draft.numTeams)) {
      return c.json({ error: `draftPosition must be 1..${draft.numTeams}` }, 400);
    }
    patch.draftPosition = slot ?? null;
  }
  if ("committedBuild" in body) patch.committedBuild = body.committedBuild ?? null;
  const updated = await updateDraft(draft.id, patch);
  return c.json({ draft: updated });
});

draftRoutes.post("/teams/:id/draft/picks", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  const body = await c.req.json<{ playerKey: string; teamKey?: string }>();
  if (!body.playerKey) return c.json({ error: "playerKey required" }, 400);
  const practice = draft.mode === "practice";
  await markPick(draft, ctx.team, {
    playerKey: body.playerKey,
    teamKey: body.teamKey,
    source: practice ? "practice" : "manual",
  });
  if (practice) {
    const board = await projectedBoard(ctx.team, ctx.yahoo, ctx.settings, draft);
    await practiceUntilOurTurn(draft, ctx.team, board);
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

/** Start a practice draft: our slot must be known so the simulator knows when to stop. */
draftRoutes.post("/teams/:id/draft/practice", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  let draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  if (draft.draftPosition == null) return c.json({ error: "Set your draft slot first" }, 400);
  await clearPicks(draft);
  draft = await updateDraft(draft.id, { mode: "practice", status: "live" });
  const board = await projectedBoard(ctx.team, ctx.yahoo, ctx.settings, draft);
  await practiceUntilOurTurn(draft, ctx.team, board);
  await audit({ teamId: ctx.team.id, userId: ctx.team.userId, action: "draft.practice_started", detail: { slot: draft.draftPosition } });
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

/** Leave practice: drop simulated picks and go back to following Yahoo. */
draftRoutes.post("/teams/:id/draft/reset", async (c) => {
  const ctx = await context(c.get("userId"), c.req.param("id"));
  if (!ctx) return c.json({ error: "not found" }, 404);
  const draft = await ensureDraft(ctx.team, ctx.yahoo, ctx.settings);
  await clearPicks(draft);
  await updateDraft(draft.id, { mode: "yahoo", status: "prep", lastSyncAt: null, committedBuild: null });
  return c.json({ ok: true });
});
