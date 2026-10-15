import { eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import { drafts, teams } from "../db/schema.js";
import { isLocalTeam } from "../draft/local.js";
import { hourInNewYork } from "../dates.js";
import { log } from "../log.js";
import { staleProjectionSeasons, teamsNearDraft } from "./draft.js";
import { drainJobs, enqueueJob } from "./queue.js";

let timer: ReturnType<typeof setInterval> | null = null;

function inLineupWindow(hour: number): boolean {
  return (hour >= 7 && hour <= 11) || (hour >= 16 && hour <= 23);
}

function inWaiverWindow(hour: number): boolean {
  return hour <= 2 || (hour >= 10 && hour <= 12) || hour >= 23;
}

function inTradeWindow(hour: number): boolean {
  return hour === 11;
}

function inOutcomeWindow(hour: number): boolean {
  return hour === 4;
}

export async function tick(): Promise<void> {
  const hour = hourInNewYork();
  const allTeams = await db.select().from(teams).where(eq(teams.sport, "nba"));
  const now = Date.now();

  for (const team of allTeams) {
    if (isLocalTeam(team)) continue;
    if (team.autoLineup && inLineupWindow(hour)) {
      const last = team.lastLineupRunAt?.getTime() ?? 0;
      if (now - last > 15 * 60 * 1000) {
        await enqueueJob({ kind: "lineup", teamId: team.id });
      }
    }
    if (inWaiverWindow(hour)) {
      const last = team.lastWaiverRunAt?.getTime() ?? 0;
      if (now - last > 30 * 60 * 1000) {
        await enqueueJob({ kind: "waiver_scan", teamId: team.id });
      }
    }
    if (inTradeWindow(hour)) {
      const last = team.lastTradeRunAt?.getTime() ?? 0;
      if (now - last > 20 * 60 * 60 * 1000) {
        await enqueueJob({ kind: "trade_scan", teamId: team.id });
      }
    }
    if (inOutcomeWindow(hour)) {
      const last = team.lastOutcomeRunAt?.getTime() ?? 0;
      if (now - last > 20 * 60 * 60 * 1000) {
        await enqueueJob({ kind: "outcome_backfill", teamId: team.id });
      }
    }
  }

  await scheduleDraftJobs(now);

  const ran = await drainJobs(8);
  if (ran) log.info("jobs drained", { ran });
}

/** Keep projections fresh for teams with an open draft, and poll Yahoo around draft time. */
async function scheduleDraftJobs(now: number): Promise<void> {
  const open = await db
    .select({ teamId: drafts.teamId, season: teams.season })
    .from(drafts)
    .innerJoin(teams, eq(teams.id, drafts.teamId))
    .where(ne(drafts.status, "done"));
  const stale = await staleProjectionSeasons([...new Set(open.map((r) => r.season))], now);
  for (const row of open) {
    if (stale.has(row.season)) await enqueueJob({ kind: "projections_refresh", teamId: row.teamId });
  }
  for (const teamId of await teamsNearDraft(now)) {
    await enqueueJob({ kind: "draft_sync", teamId });
  }
  // Intel only matters once someone has a board; each source keeps its own cadence inside the job.
  if (open.length && now - lastIntelEnqueue >= INTEL_EVERY_MS) {
    lastIntelEnqueue = now;
    await enqueueJob({ kind: "intel_ingest", teamId: null });
  }
}

const INTEL_EVERY_MS = 10 * 60 * 1000;
let lastIntelEnqueue = 0;

export function startScheduler(): void {
  if (timer) return;
  timer = setInterval(() => {
    tick().catch((error) => log.error("scheduler tick failed", { error: String(error) }));
  }, 60_000);
  tick().catch((error) => log.error("scheduler first tick failed", { error: String(error) }));
  log.info("scheduler started");
}
