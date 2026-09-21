import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { PairDossier } from "./dossier.js";

export const verdictSchema = z.object({
  verdict: z.enum(["add_now", "add_if_slot", "watch", "pass"]),
  confidence: z.number().min(0).max(1),
  horizon: z.enum(["this_week", "rest_of_season", "both"]),
  roleChange: z.boolean(),
  evidence: z.array(z.string()).max(6),
  risks: z.array(z.string()).max(5),
  rationale: z.string().max(600),
  suggestedFaabBid: z.number().int().min(0).nullable(),
});

export type Verdict = z.infer<typeof verdictSchema>;

const SYSTEM_PROMPT = `You are a fantasy basketball analyst scoring one proposed add/drop for an NBA league on Yahoo.
You do not execute anything. A deterministic system already computed value numbers and an add-budget verdict; your job is to judge whether the story behind the numbers holds up and to explain it in plain English.

Rules:
- Cite specific facts from the dossier in "evidence" (minutes, dates, injuries, news). Do not invent facts.
- "add_now": clear upgrade worth spending a weekly add on today.
- "add_if_slot": upgrade only if the roster has room or the drop is truly expendable.
- "watch": interesting but unproven (one good game, no role change, or news is stale).
- "pass": not worth it.
- Lower your confidence when news is older than 3 days, minutes are not starter-level, or the box score came from garbage time or a blowout.
- roleChange is true only when there is a concrete reason minutes should stay up (teammate out, listed starter, trade).
- suggestedFaabBid: only when the league uses FAAB, otherwise null. Keep it proportional to the gain.
- rationale: two sentences, plain language, no hype.`;

export async function judgePair(dossier: PairDossier, model: LanguageModel): Promise<Verdict> {
  const { output } = await generateText({
    model,
    system: SYSTEM_PROMPT,
    prompt: JSON.stringify(dossier),
    output: Output.object({ schema: verdictSchema }),
    temperature: 0.2,
  });
  return output;
}
