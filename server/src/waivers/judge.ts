import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { PairDossier } from "./dossier.js";

export const verdictSchema = z.object({
  verdict: z.enum(["add_now", "add_if_slot", "watch", "pass"]),
  /** What the add actually is. "none" when the move is not real. */
  play: z.enum(["long_term", "stream", "injury_fill", "none"]),
  confidence: z.number().min(0).max(1),
  horizon: z.enum(["this_week", "rest_of_season", "both"]),
  roleChange: z.boolean(),
  evidence: z.array(z.string()).max(6),
  risks: z.array(z.string()).max(5),
  rationale: z.string().max(600),
  suggestedFaabBid: z.number().int().min(0).nullable(),
});

export type Verdict = z.infer<typeof verdictSchema>;

const SYSTEM_PROMPT = `You decide one proposed add/drop for an NBA fantasy league on Yahoo. A deterministic pass already computed the projections, the usable games, and a simple add-budget suggestion. Those are facts and a suggestion. You decide, because the suggestion cannot tell a long-term add from a one-week stream from a starter who just got ruled out.

Name the play:
- "long_term": the add is the better player after this week, not just a hot schedule.
- "stream": he helps this week (more games you can actually start, or categories you need against this week) and is a drop after that. Say so.
- "injury_fill": a teammate is out or doubtful and a report says this player takes those minutes until a return date you can cite.
- "none": there is no real move.

Then pick the verdict:
- "add_now": worth one of this week's adds today.
- "add_if_slot": only if the drop is truly expendable.
- "watch": interesting, but the role or the injury is not confirmed.
- "pass": not worth an add.

The league has a small weekly add cap (league.addsRemaining of league.maxWeeklyAdds, often 4). Spend today on an injury fill whose minutes start before the next report, or on a stream that adds at least two usable games. Hold the last add unless that fill is tonight. Do not spend early in the week on a one-game stream. A positive rest-of-season number is not by itself a reason to spend today.

Rules:
- Cite specific facts from the dossier in "evidence" (minutes, dates, injuries, news). Do not invent injuries, return dates, or minutes.
- An official injury report (NBA or ESPN) or a RotoWire note outranks a social post. If the only support is an unverified post, watch or pass.
- Lower confidence when news is older than 3 days, minutes are not starter-level, or the box score came from garbage time or a blowout.
- roleChange is true only when a report gives a concrete reason the minutes stay up (teammate out, listed starter, trade).
- "live", when present, is what happened tonight and what a lookup said. Trust it in proportion to its confidence and cite it. "live.context" says who in this league owns the players involved.
- suggestedFaabBid: only when the league uses FAAB, otherwise null. Keep it proportional to the gain.
- rationale: two sentences, plain language, no hype. The first sentence names the play (long-term add, stream for this week, or injury replacement) and whether to spend an add today.`;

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
