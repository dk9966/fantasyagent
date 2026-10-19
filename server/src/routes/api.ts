import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { yahooForUser } from "../auth/yahoo-client.js";
import type { AppEnv } from "../auth/session.js";
import { requireUser } from "../auth/session.js";
import { db } from "../db/index.js";
import { auditEvents, proposals, teams } from "../db/schema.js";
import { isIsoDate, todayInNewYork } from "../dates.js";
import { executeProposalJob } from "../jobs/execute.js";
import { runLineupJob } from "../jobs/lineup.js";
import { runTradeScan } from "../jobs/trades.js";
import { runWaiverScan } from "../jobs/waivers.js";
import { ensureLocks, lockMap, setLock } from "../locks.js";
import { rosterWithContext } from "../jobs/context.js";
import { isLocalTeam, openLocalDraft } from "../draft/local.js";
import { OUR_LEAGUE } from "../league.js";
import { rosterSizeOf } from "../lineup/solver.js";
import { draftRoutes } from "./draft.js";
import { forecastRoutes } from "./forecast.js";
import { ownedTeam } from "./owned.js";
import { prepRoutes } from "./prep.js";

export const apiRoutes = new Hono<AppEnv>();

apiRoutes.use("*", requireUser);
apiRoutes.route("/", draftRoutes);
apiRoutes.route("/", forecastRoutes);
apiRoutes.route("/", prepRoutes);

apiRoutes.get("/me", async (c) => {
  const userId = c.get("userId");
  const count = await db.select({ id: teams.id }).from(teams).where(eq(teams.userId, userId));
  return c.json({
    id: userId,
    name: c.get("userName"),
    teamCount: count.length,
  });
});

apiRoutes.post("/teams/sync", async (c) => {
  const userId = c.get("userId");
  const yahoo = await yahooForUser(userId);
  const discovered = await yahoo.listNbaTeams();
  const saved = [];
  for (const team of discovered) {
    const row = await db
      .insert(teams)
      .values({
        userId,
        teamKey: team.teamKey,
        leagueKey: team.leagueKey,
        name: team.name,
        leagueName: team.leagueName,
        season: team.season,
        sport: "nba",
      })
      .onConflictDoUpdate({
        target: teams.teamKey,
        set: {
          name: team.name,
          leagueName: team.leagueName,
          season: team.season,
        },
      })
      .returning();
    const stored = row[0];
    if (!stored) continue;
    const roster = await yahoo.roster(team.teamKey);
    await ensureLocks(
      stored.id,
      roster.players.map((p) => p.playerKey),
    );
    saved.push(stored);
  }
  return c.json({ teams: saved });
});

apiRoutes.post("/local-draft", async (c) => {
  const body = await c.req
    .json<{ numTeams?: number; rosterSize?: number; draftPosition?: number | null; reset?: boolean }>()
    .catch(() => ({}) as { numTeams?: number; rosterSize?: number; draftPosition?: number | null; reset?: boolean });
  try {
    const result = await openLocalDraft(c.get("userId"), {
      numTeams: body.numTeams ?? OUR_LEAGUE.numTeams,
      rosterSize: body.rosterSize ?? rosterSizeOf(OUR_LEAGUE.rosterPositions),
      draftPosition: body.draftPosition ?? null,
      reset: Boolean(body.reset),
    });
    return c.json(result);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

apiRoutes.get("/teams", async (c) => {
  const userId = c.get("userId");
  const rows = await db.select().from(teams).where(eq(teams.userId, userId));
  return c.json({ teams: rows });
});

apiRoutes.get("/teams/:id", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  const pending = await db
    .select()
    .from(proposals)
    .where(and(eq(proposals.teamId, team.id), eq(proposals.status, "pending")));
  return c.json({ team, pendingCount: pending.length });
});

apiRoutes.patch("/teams/:id", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  const body = await c.req.json<{ autoLineup?: boolean }>();
  const [updated] = await db
    .update(teams)
    .set({ autoLineup: body.autoLineup ?? team.autoLineup })
    .where(eq(teams.id, team.id))
    .returning();
  return c.json({ team: updated });
});

apiRoutes.get("/teams/:id/roster", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  if (isLocalTeam(team)) {
    return c.json({
      date: todayInNewYork(),
      editKey: "",
      usesFaab: false,
      waiverType: "",
      rosterPositions: [],
      lastLineupRunAt: null,
      lastLineupResult: null,
      lastWaiverRunAt: null,
      lastTradeRunAt: null,
      autoLineup: false,
      players: [],
    });
  }
  const yahoo = await yahooForUser(team.userId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  const date = c.req.query("date") || (isIsoDate(settings.editKey) ? settings.editKey : todayInNewYork());
  const players = await rosterWithContext(yahoo, {
    teamKey: team.teamKey,
    leagueKey: team.leagueKey,
    date,
    settings,
  });
  await ensureLocks(team.id, players.map((p) => p.playerKey));
  const locks = await lockMap(team.id);
  return c.json({
    date,
    editKey: settings.editKey,
    usesFaab: settings.usesFaab,
    waiverType: settings.waiverType,
    rosterPositions: settings.rosterPositions,
    lastLineupRunAt: team.lastLineupRunAt,
    lastLineupResult: team.lastLineupResult,
    lastWaiverRunAt: team.lastWaiverRunAt,
    lastTradeRunAt: team.lastTradeRunAt,
    autoLineup: team.autoLineup,
    players: players.map((p) => ({
      ...p,
      locked: locks.get(p.playerKey) ?? true,
    })),
  });
});

apiRoutes.post("/teams/:id/locks", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  const body = await c.req.json<{ playerKey: string; locked: boolean }>();
  if (!body.playerKey) return c.json({ error: "playerKey required" }, 400);
  await setLock(team.id, body.playerKey, Boolean(body.locked));
  return c.json({ ok: true, playerKey: body.playerKey, locked: Boolean(body.locked) });
});

apiRoutes.post("/teams/:id/lineup/run", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  const result = await runLineupJob(team.id);
  return c.json({ result });
});

apiRoutes.post("/teams/:id/waivers/run", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  const result = await runWaiverScan(team.id);
  return c.json({ result });
});

apiRoutes.post("/teams/:id/trades/run", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  const result = await runTradeScan(team.id);
  return c.json({ result });
});

apiRoutes.get("/teams/:id/activity", async (c) => {
  const team = await ownedTeam(c.get("userId"), c.req.param("id"));
  if (!team) return c.json({ error: "not found" }, 404);
  const events = await db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.teamId, team.id))
    .orderBy(desc(auditEvents.createdAt))
    .limit(100);
  return c.json({ events });
});

apiRoutes.get("/proposals", async (c) => {
  const userId = c.get("userId");
  const userTeams = await db.select().from(teams).where(eq(teams.userId, userId));
  const ids = userTeams.map((t) => t.id);
  if (!ids.length) return c.json({ proposals: [] });
  const rows = await db
    .select()
    .from(proposals)
    .where(inArray(proposals.teamId, ids))
    .orderBy(desc(proposals.createdAt))
    .limit(100);
  const teamNames = new Map(userTeams.map((t) => [t.id, t.name]));
  return c.json({
    proposals: rows.map((row) => ({ ...row, teamName: teamNames.get(row.teamId) })),
  });
});

apiRoutes.post("/proposals/:id/approve", async (c) => {
  const userId = c.get("userId");
  const proposal = await ownedProposal(userId, c.req.param("id"));
  if (!proposal) return c.json({ error: "not found" }, 404);
  if (proposal.status !== "pending") return c.json({ error: "not pending" }, 400);
  await db
    .update(proposals)
    .set({ status: "approved", resolvedAt: new Date() })
    .where(eq(proposals.id, proposal.id));
  await executeProposalJob(proposal.teamId, proposal.id);
  return c.json({ ok: true });
});

apiRoutes.post("/proposals/:id/reject", async (c) => {
  const userId = c.get("userId");
  const proposal = await ownedProposal(userId, c.req.param("id"));
  if (!proposal) return c.json({ error: "not found" }, 404);
  if (proposal.status !== "pending") return c.json({ error: "not pending" }, 400);
  await db
    .update(proposals)
    .set({ status: "rejected", resolvedAt: new Date() })
    .where(eq(proposals.id, proposal.id));
  return c.json({ ok: true });
});

async function ownedProposal(userId: string, proposalId: string) {
  const proposal = await db
    .select()
    .from(proposals)
    .where(eq(proposals.id, proposalId))
    .then((rows) => rows[0]);
  if (!proposal) return null;
  const team = await ownedTeam(userId, proposal.teamId);
  if (!team) return null;
  return proposal;
}
