import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { jobs } from "../db/schema.js";
import { log } from "../log.js";
import { refreshForecasts } from "../forecast/service.js";
import { runIntelIngest } from "../intel/ingest.js";
import { runLiveWatch } from "../live/watch.js";
import { runDraftSync, runProjectionsRefresh } from "./draft.js";
import { runLineupJob } from "./lineup.js";
import { runOutcomeBackfill } from "./outcomes.js";
import { runTradeScan } from "./trades.js";
import { runWaiverScan } from "./waivers.js";
import { executeProposalJob } from "./execute.js";

export type JobKind =
  | "lineup"
  | "waiver_scan"
  | "trade_scan"
  | "execute_proposal"
  | "outcome_backfill"
  | "projections_refresh"
  | "draft_sync"
  | "intel_ingest"
  | "forecast_refresh"
  | "live_watch";

export async function enqueueJob(opts: {
  kind: JobKind;
  /** null for league-wide work such as intel ingestion. */
  teamId: string | null;
  payload?: Record<string, unknown>;
  runAfter?: Date;
}): Promise<string | null> {
  if (opts.kind !== "execute_proposal") {
    const sameTeam = opts.teamId == null ? isNull(jobs.teamId) : eq(jobs.teamId, opts.teamId);
    const existing = await db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.kind, opts.kind), sameTeam, eq(jobs.status, "pending")))
      .then((rows) => rows[0]);
    if (existing) return existing.id;
  }
  const inserted = await db
    .insert(jobs)
    .values({
      kind: opts.kind,
      teamId: opts.teamId,
      payload: opts.payload ?? {},
      runAfter: opts.runAfter ?? new Date(),
    })
    .returning({ id: jobs.id });
  return inserted[0]?.id ?? null;
}

export async function claimJob(): Promise<typeof jobs.$inferSelect | null> {
  const rows = await db.execute(sql`
    UPDATE jobs
    SET status = 'running', attempts = attempts + 1
    WHERE id = (
      SELECT id FROM jobs
      WHERE status = 'pending' AND run_after <= now()
      ORDER BY run_after
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id, kind, team_id, status, run_after, attempts, last_error, payload, created_at
  `);
  const raw = (Array.isArray(rows) ? rows[0] : null) as
    | {
        id: string;
        kind: string;
        team_id: string | null;
        status: string;
        run_after: Date | string;
        attempts: number;
        last_error: string | null;
        payload: Record<string, unknown>;
        created_at: Date | string;
      }
    | undefined;
  if (!raw) return null;
  return {
    id: raw.id,
    kind: raw.kind,
    teamId: raw.team_id,
    status: raw.status,
    runAfter: new Date(raw.run_after),
    attempts: raw.attempts,
    lastError: raw.last_error,
    payload: raw.payload ?? {},
    createdAt: new Date(raw.created_at),
  };
}

async function finish(id: string, status: "done" | "failed", lastError?: string): Promise<void> {
  await db
    .update(jobs)
    .set({ status, lastError: lastError ?? null })
    .where(eq(jobs.id, id));
}

export async function processOneJob(): Promise<boolean> {
  const job = await claimJob();
  if (!job) return false;
  try {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    switch (job.kind) {
      case "lineup":
        if (job.teamId) await runLineupJob(job.teamId);
        break;
      case "waiver_scan":
        if (job.teamId) await runWaiverScan(job.teamId);
        break;
      case "trade_scan":
        if (job.teamId) await runTradeScan(job.teamId);
        break;
      case "execute_proposal":
        if (job.teamId) await executeProposalJob(job.teamId, String(payload.proposalId || ""));
        break;
      case "outcome_backfill":
        if (job.teamId) await runOutcomeBackfill(job.teamId);
        break;
      case "projections_refresh":
        if (job.teamId) await runProjectionsRefresh(job.teamId);
        break;
      case "draft_sync":
        if (job.teamId) await runDraftSync(job.teamId);
        break;
      case "intel_ingest":
        await runIntelIngest();
        break;
      case "forecast_refresh":
        await refreshForecasts();
        break;
      case "live_watch":
        await runLiveWatch();
        break;
      default:
        throw new Error(`Unknown job kind ${job.kind}`);
    }
    await finish(job.id, "done");
  } catch (error) {
    log.error("job failed", { id: job.id, kind: job.kind, error: String(error) });
    await finish(job.id, "failed", String(error));
  }
  return true;
}

export async function drainJobs(max = 10): Promise<number> {
  let n = 0;
  while (n < max) {
    const ran = await processOneJob();
    if (!ran) break;
    n += 1;
  }
  return n;
}
