/**
 * The model's two jobs on draft night: explain the pick the numbers already
 * chose, and write a pre-draft plan. It never changes a value.
 */
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { IntelBullet } from "../intel/ingest.js";
import type { BoardPlayer } from "./board.js";
import type { Category } from "./categories.js";
import { buildLabel, type BuildFit } from "./punt.js";
import type { Candidate, Field } from "./recommend.js";

export const commentarySchema = z.object({
  pick: z.string().max(80),
  whyNow: z.string().max(400),
  puntImplication: z.string().max(300),
  risks: z.array(z.string().max(160)).max(4),
  intelCited: z.array(z.string()).max(6),
  rationale: z.string().max(500),
});
export type Commentary = z.infer<typeof commentarySchema>;

export const planSchema = z.object({
  summary: z.string().max(600),
  builds: z
    .array(
      z.object({
        buildId: z.string(),
        why: z.string().max(300),
        anchors: z.array(z.string()).max(5),
      }),
    )
    .max(3),
  rounds: z
    .array(
      z.object({
        round: z.number().int(),
        pick: z.number().int(),
        targets: z.array(z.object({ name: z.string(), why: z.string().max(160) })).max(4),
        fallback: z.string().max(200),
      }),
    )
    .max(8),
  watchouts: z.array(z.string().max(200)).max(6),
});
export type DraftPlan = z.infer<typeof planSchema>;

const LEAGUE_RULES = `League: 9-category head-to-head, each category is its own weekly win (FG%, FT%, 3PM, PTS, REB, AST, STL, BLK, TO where fewer turnovers win). Snake draft on Yahoo.
Values are G-scores: standardized per-category contributions versus the draftable pool, discounted for weekly volatility. Positive is good in every category (TO is already flipped). "Punt X" means we concede category X and only count the rest.
The rest of the draft is forecast: other teams pick near ADP and lean toward the punts their picks show. A candidate's winRate and a build's fit are our projected chance of winning a week against the average rival once the draft is played out that way. A week is won by taking a majority of categories, so the goal is to be favored in at least five categories against every rival. The field lists each rival's leans and the categories we are ahead or behind in against them.`;

const COMMENT_SYSTEM = `You are a fantasy basketball analyst sitting next to a manager during a live draft.
${LEAGUE_RULES}
A deterministic model has already ranked the candidates. Your job is to explain, in plain language, why the top pick makes sense now, what it means for the punt build, and what could go wrong. You may prefer the second or third candidate only if the intel gives a concrete reason the numbers missed (injury, role change, trade); say so plainly.

Rules:
- pick: the candidate's name.
- whyNow: two or three sentences. Mention the survival odds if they matter (a player who will be gone before our next pick is a reason to take him now).
- puntImplication: one or two sentences on how this pick leans the build and which categories it swings against the field.
- risks: concrete, from the data. No generic "injury risk" without a fact behind it.
- intelCited: ids of intel facts you relied on. Only ids from the input.
- rationale: two sentences a manager can read in five seconds. No hype.`;

const PLAN_SYSTEM = `You are preparing a manager for a snake draft.
${LEAGUE_RULES}
You get the manager's slot, their pick numbers, the leading builds with fit scores and anchor players, the field as forecast, and for each early round the candidates the forecast room leaves us, each round assuming we took the previous round's first candidate. Write a plan they can glance at during the draft.

Rules:
- summary: three or four sentences on how to approach this slot, including which categories the room is likely to leave cheap.
- builds: the leading builds, why each fits this slot, and the anchors to watch for.
- rounds: one entry per round given, with 2-4 targets in priority order and a fallback if they are gone. Use only players from the input.
- watchouts: injuries, ADP traps, or position crunches from the input. Cite intel when you use it.`;

type CandidateInput = {
  name: string;
  team: string;
  positions: string[];
  adp: number | null;
  gp: number;
  winRate: number;
  survivalNext: number;
  strengths: Category[];
  weaknesses: Category[];
  swings: Category[];
  valueByBuild: Array<{ build: string; value: number }>;
  reasons: string[];
  intel: Array<{ id: string; kind: string; direction: string; summary: string; source: string; ageDays: number }>;
};

function ageDays(date: Date, now: Date): number {
  return Math.round((now.getTime() - date.getTime()) / 86_400_000);
}

export function candidateInput(c: Candidate, intel: IntelBullet[], now = new Date()): CandidateInput {
  return {
    name: c.player.name,
    team: c.player.team,
    positions: c.player.positions,
    adp: c.player.adp,
    gp: Math.round(c.player.gp),
    winRate: Number(c.winRate.toFixed(3)),
    survivalNext: Number(c.survivalNext.toFixed(2)),
    strengths: c.strengths,
    weaknesses: c.weaknesses,
    swings: c.swings,
    valueByBuild: c.valueByBuild.map((v) => ({ build: v.buildId, value: Number(v.value.toFixed(2)) })),
    reasons: c.reasons,
    intel: intel.map((f) => ({
      id: f.id,
      kind: f.kind,
      direction: f.direction,
      summary: f.summary,
      source: f.source,
      ageDays: ageDays(f.publishedAt, now),
    })),
  };
}

export function buildInput(fit: BuildFit, weight: number) {
  return {
    id: fit.build.id,
    label: buildLabel(fit.build),
    weight: Number(weight.toFixed(2)),
    fit: Number(fit.fit.toFixed(3)),
    anchorsOnBoard: fit.anchors.map((a) => a.name),
  };
}

export function fieldInput(field: Field) {
  return {
    build: field.buildId,
    winRate: Number(field.winRate.toFixed(3)),
    rivals: field.rivals.map((r) => ({
      slot: r.slot,
      leans: r.leans,
      winProb: Number(r.winProb.toFixed(2)),
      ahead: r.ahead,
      behind: r.behind,
    })),
  };
}

export function rosterInput(roster: BoardPlayer[], categories: Category[]) {
  const profile = Object.fromEntries(
    categories.map((cat) => [cat, Number(roster.reduce((sum, p) => sum + p.scores[cat], 0).toFixed(2))]),
  );
  return { players: roster.map((p) => `${p.name} (${p.positions.join("/")})`), categoryProfile: profile };
}

export async function commentOnPick(
  input: {
    round: number;
    currentPick: number;
    ourNextPick: number | null;
    openSlots: string[];
    builds: ReturnType<typeof buildInput>[];
    field: ReturnType<typeof fieldInput>;
    roster: ReturnType<typeof rosterInput>;
    candidates: CandidateInput[];
  },
  model: LanguageModel,
): Promise<Commentary> {
  const { output } = await generateText({
    model,
    system: COMMENT_SYSTEM,
    prompt: JSON.stringify(input),
    output: Output.object({ schema: commentarySchema }),
    temperature: 0.2,
  });
  return output;
}

export async function writePlan(
  input: {
    slot: number;
    numTeams: number;
    ourPicks: number[];
    builds: ReturnType<typeof buildInput>[];
    field: ReturnType<typeof fieldInput>;
    rounds: Array<{ round: number; pick: number; candidates: CandidateInput[] }>;
  },
  model: LanguageModel,
): Promise<DraftPlan> {
  const { output } = await generateText({
    model,
    system: PLAN_SYSTEM,
    prompt: JSON.stringify(input),
    output: Output.object({ schema: planSchema }),
    temperature: 0.3,
  });
  return output;
}
