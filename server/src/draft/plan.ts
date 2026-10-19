import { env } from "../env.js";
import { intelFor } from "../intel/ingest.js";
import { resolveModel } from "../llm/model.js";
import type { YahooClient } from "../yahoo/client.js";
import type { LeagueSettings } from "../yahoo/types.js";
import { buildInput, candidateInput, fieldInput, writePlan, type DraftPlan } from "./judge.js";
import { openRoom, playOut } from "./field.js";
import { PLAYOFFS } from "../league.js";
import { scoringOf } from "./matchup.js";
import { pickNumber, picksForSlot } from "./order.js";
import { recommend, type Recommendation } from "./recommend.js";
import { ensureDraft, loadPicks, projectedBoard, updateDraft, type Draft, type Team } from "./service.js";

const PLAN_ROUNDS = 8;
const TARGETS_PER_ROUND = 6;

export type SavedPlan = DraftPlan & { generatedAt: string; slot: number };

/**
 * Prep-mode plan for our slot. Each round starts from the room's forecast
 * picks and our planned picks before it, so targets are the players the room
 * is expected to leave us. One larger-model call.
 */
export async function writeDraftPlan(team: Team, yahoo: YahooClient | null, settings: LeagueSettings): Promise<SavedPlan> {
  const model = resolveModel(env.llmModel);
  if (!model) throw new Error("Set LLM_MODEL to generate a draft plan");
  const draft: Draft = await ensureDraft(team, yahoo, settings);
  const slot = draft.draftPosition;
  if (slot == null) throw new Error("Set your draft slot first");

  const [board, picks] = await Promise.all([projectedBoard(team, yahoo, settings, draft), loadPicks(draft.id)]);
  const ourKeys = new Set(picks.filter((p) => p.teamKey === team.teamKey).map((p) => p.playerKey));
  const ourPicks = picksForSlot(slot, draft.numTeams, draft.rosterSize);
  /** Picks made so far, then the room's forecast picks and our planned ones. */
  const forecast = picks.map((p) => ({ pick: p.pick, playerKey: p.playerKey }));
  const league = {
    board,
    ourPlayerKeys: ourKeys,
    ourSlot: slot,
    numTeams: draft.numTeams,
    rosterSize: draft.rosterSize,
    scoring: scoringOf(settings.scoringType),
    playoff: scoringOf(settings.scoringType) === "categories" ? PLAYOFFS : null,
  };

  const rounds: Array<{ round: number; pick: number; rec: Recommendation }> = [];
  for (let round = 1; round <= Math.min(PLAN_ROUNDS, draft.rosterSize); round += 1) {
    const pick = pickNumber(round, slot, draft.numTeams);
    if (pick <= forecast.length) continue;
    const fromPick = forecast.length + 1;
    const room = openRoom({ ...league, picks: forecast, remainingPicks: ourPicks.filter((p) => p >= pick), fromPick });
    forecast.push(...playOut(room, []).picks.filter((p) => p.pick < pick));

    const rec = recommend({
      ...league,
      picks: forecast,
      rosterPositions: settings.rosterPositions,
      currentPick: pick,
      round,
      remainingPicks: ourPicks.filter((p) => p >= pick),
      limit: TARGETS_PER_ROUND,
    });
    rounds.push({ round, pick, rec });
    const target = rec.candidates[0];
    if (target) {
      forecast.push({ pick, playerKey: target.player.playerKey });
      ourKeys.add(target.player.playerKey);
    }
  }

  const first = rounds[0]!.rec;
  const weights = new Map(first.weights.map((w) => [w.buildId, w.weight]));
  const builds = [...first.builds]
    .sort((a, b) => (weights.get(b.build.id) ?? 0) - (weights.get(a.build.id) ?? 0))
    .slice(0, 3)
    .map((f) => buildInput(f, weights.get(f.build.id) ?? 0));

  const keys = rounds.flatMap((r) => r.rec.candidates.map((c) => c.player.playerKey));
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
        candidates: r.rec.candidates.map((c) => candidateInput(c, intel.get(c.player.playerKey) ?? [])),
      })),
      field: fieldInput(first.field),
    },
    model,
  );
  const saved: SavedPlan = { ...plan, generatedAt: new Date().toISOString(), slot };
  await updateDraft(draft.id, { plan: saved });
  return saved;
}
