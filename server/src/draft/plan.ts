import { env } from "../env.js";
import { intelFor } from "../intel/ingest.js";
import { resolveModel } from "../llm/model.js";
import type { YahooClient } from "../yahoo/client.js";
import type { LeagueSettings } from "../yahoo/types.js";
import { buildInput, candidateInput, writePlan, type DraftPlan } from "./judge.js";
import { pickNumber, picksForSlot } from "./order.js";
import { recommend, survivalAt } from "./recommend.js";
import { ensureDraft, loadPicks, projectedBoard, updateDraft, type Draft, type Team } from "./service.js";

const PLAN_ROUNDS = 8;
const TARGETS_PER_ROUND = 6;
/** A target should have at least this chance of reaching our pick. */
const MIN_SURVIVAL = 0.4;

export type SavedPlan = DraftPlan & { generatedAt: string; slot: number };

/** Prep-mode plan for our slot: leading builds plus targets by round. One larger-model call. */
export async function writeDraftPlan(team: Team, yahoo: YahooClient, settings: LeagueSettings): Promise<SavedPlan> {
  const model = resolveModel(env.llmModel);
  if (!model) throw new Error("Set LLM_MODEL to generate a draft plan");
  const draft: Draft = await ensureDraft(team, yahoo, settings);
  const slot = draft.draftPosition;
  if (slot == null) throw new Error("Set your draft slot first");

  const [board, picks] = await Promise.all([projectedBoard(team, yahoo, settings, draft), loadPicks(draft.id)]);
  const taken = new Set(picks.map((p) => p.playerKey));
  const ourKeys = new Set(picks.filter((p) => p.teamKey === team.teamKey).map((p) => p.playerKey));
  const ourPicks = picksForSlot(slot, draft.numTeams, draft.rosterSize);

  const rounds = Array.from({ length: Math.min(PLAN_ROUNDS, draft.rosterSize) }, (_, i) => i + 1).map((round) => {
    const pick = pickNumber(round, slot, draft.numTeams);
    const rec = recommend({
      board,
      taken,
      ourPlayerKeys: ourKeys,
      rosterPositions: settings.rosterPositions,
      currentPick: pick,
      round,
      remainingPicks: ourPicks.filter((p) => p >= pick),
      committedBuild: draft.committedBuild,
      limit: 60,
    });
    const candidates = rec.candidates
      .filter((c) => survivalAt(c.player.adp, pick, round) >= MIN_SURVIVAL)
      .slice(0, TARGETS_PER_ROUND);
    return { round, pick, rec, candidates };
  });

  const first = rounds[0]!.rec;
  const weights = new Map(first.weights.map((w) => [w.buildId, w.weight]));
  const builds = [...first.builds]
    .sort((a, b) => (weights.get(b.build.id) ?? 0) - (weights.get(a.build.id) ?? 0))
    .slice(0, 3)
    .map((f) => buildInput(f, weights.get(f.build.id) ?? 0));

  const keys = rounds.flatMap((r) => r.candidates.map((c) => c.player.playerKey));
  const intel = await intelFor(keys, 1);

  const plan = await writePlan(
    {
      slot,
      numTeams: draft.numTeams,
      ourPicks,
      builds,
      rounds: rounds.map((r) => ({
        round: r.round,
        pick: r.pick,
        candidates: r.candidates.map((c) => candidateInput(c, intel.get(c.player.playerKey) ?? [])),
      })),
    },
    model,
  );
  const saved: SavedPlan = { ...plan, generatedAt: new Date().toISOString(), slot };
  await updateDraft(draft.id, { plan: saved });
  return saved;
}
