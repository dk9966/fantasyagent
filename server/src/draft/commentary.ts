import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { draftRecommendations } from "../db/schema.js";
import { env } from "../env.js";
import type { IntelBullet } from "../intel/ingest.js";
import { resolveModel } from "../llm/model.js";
import { log } from "../log.js";
import type { BoardPlayer } from "./board.js";
import type { Category } from "./categories.js";
import { buildInput, candidateInput, commentOnPick, fieldInput, rosterInput, type Commentary } from "./judge.js";
import type { Recommendation } from "./recommend.js";

/** Start writing commentary when our pick is this close. */
export const COMMENTARY_LEAD_PICKS = 2;
const TOP_N = 3;

const inFlight = new Set<string>();

export type StoredRecommendation = {
  candidates: Array<{ playerKey: string; name: string; score: number }>;
  commentary: Commentary | null;
  pending: boolean;
};

/**
 * Snapshot what the numbers said for this board state and, when a model is
 * configured, write the commentary in the background so the poll never waits.
 */
export async function ensureRecommendation(opts: {
  draftId: string;
  pick: number;
  boardHash: string;
  recommendation: Recommendation;
  roster: BoardPlayer[];
  categories: Category[];
  intel: Record<string, IntelBullet[]>;
}): Promise<StoredRecommendation> {
  const top = opts.recommendation.candidates.slice(0, TOP_N);
  const snapshot = top.map((c) => ({ playerKey: c.player.playerKey, name: c.player.name, score: c.score }));
  const where = and(
    eq(draftRecommendations.draftId, opts.draftId),
    eq(draftRecommendations.pick, opts.pick),
    eq(draftRecommendations.boardHash, opts.boardHash),
  );

  let row = await db.select().from(draftRecommendations).where(where).then((rows) => rows[0]);
  if (!row) {
    [row] = await db
      .insert(draftRecommendations)
      .values({ draftId: opts.draftId, pick: opts.pick, boardHash: opts.boardHash, candidates: snapshot })
      .onConflictDoNothing()
      .returning();
    row ??= await db.select().from(draftRecommendations).where(where).then((rows) => rows[0]);
  }

  const commentary = (row?.commentary as Commentary | null) ?? null;
  const key = `${opts.draftId}:${opts.pick}:${opts.boardHash}`;
  const model = env.llmModel ? resolveModel(env.llmModel) : null;
  const pending = Boolean(model) && !commentary;

  if (pending && !inFlight.has(key) && top.length) {
    inFlight.add(key);
    const weights = new Map(opts.recommendation.weights.map((w) => [w.buildId, w.weight]));
    const builds = [...opts.recommendation.builds]
      .sort((a, b) => (weights.get(b.build.id) ?? 0) - (weights.get(a.build.id) ?? 0))
      .slice(0, 3)
      .map((f) => buildInput(f, weights.get(f.build.id) ?? 0));
    const input = {
      round: opts.recommendation.round,
      currentPick: opts.recommendation.currentPick,
      ourNextPick: opts.recommendation.ourNextPick,
      openSlots: opts.recommendation.openSlots,
      builds,
      field: fieldInput(opts.recommendation.field),
      roster: rosterInput(opts.roster, opts.categories),
      candidates: top.map((c) => candidateInput(c, opts.intel[c.player.playerKey] ?? [])),
    };
    void commentOnPick(input, model!)
      .then((result) => db.update(draftRecommendations).set({ commentary: result }).where(where))
      .catch((error) => log.warn("draft commentary failed", { key, error: String(error) }))
      .finally(() => inFlight.delete(key));
  }

  return { candidates: snapshot, commentary, pending };
}

/** Everything we recommended for a draft, by pick, for the post-draft review. */
export async function storedRecommendations(draftId: string): Promise<Map<number, StoredRecommendation["candidates"]>> {
  const rows = await db
    .select()
    .from(draftRecommendations)
    .where(eq(draftRecommendations.draftId, draftId))
    .orderBy(draftRecommendations.pick, draftRecommendations.createdAt);
  const out = new Map<number, StoredRecommendation["candidates"]>();
  for (const row of rows) out.set(row.pick, row.candidates as StoredRecommendation["candidates"]);
  return out;
}
