import { generateText, Output } from "ai";
import { z } from "zod";
import { env } from "../env.js";
import { xaiProvider } from "../llm/model.js";
import type { LiveEvent } from "./triggers.js";

export const findingSchema = z.object({
  cause: z.enum(["injury", "illness", "ejection", "rest", "foul_trouble", "blowout", "rotation_change", "unknown"]),
  lasting: z.boolean(),
  beneficiaries: z.array(z.string().max(80)).max(3),
  summary: z.string().max(280),
  confidence: z.number().min(0).max(1),
});

export type Finding = z.infer<typeof findingSchema> & { sources: string[] };

const LIVE_PROMPT = `You check what is happening in a live NBA game for a fantasy basketball manager. You get one fact from tonight's box score. Search X for posts from the last few hours that explain it. Use team beat writers, team accounts, and national NBA reporters. Ignore fan accounts.

Fields:
- cause: why it happened. unknown when no post explains it.
- lasting: true only when posts support the change carrying past tonight, such as an injury with him ruled out or a reported lineup change. Foul trouble, rest, blowouts, and ejections are not lasting.
- beneficiaries: up to three teammates expected to absorb the minutes, by full name. For a bench player playing more, include him. Empty when nobody is clear.
- summary: one plain sentence a manager can act on. No hype.
- confidence: how well the posts support the summary. Under 0.5 when it rests on speculation, a fan post, or one unverified post.`;

const INJURY_PROMPT = `You check an injury for a fantasy basketball manager. Search only the NBA official injury report, ESPN's injury report, and RotoWire. Do not use fan posts, forums, or unsourced rumors. If those reports do not confirm it, say so.

Fields:
- cause: injury or illness when a report says so, otherwise unknown.
- lasting: true only when a report rules him out of a later game, lists him doubtful, or gives a return date past tonight. Questionable is not lasting.
- beneficiaries: teammates a report says will start or take the minutes, by full name. Empty when no report names them. Do not guess a replacement.
- summary: one plain sentence a manager can act on, naming the report. No hype.
- confidence: under 0.5 unless an official injury report, ESPN, or RotoWire confirms the summary.`;

/** Sites Grok may use for an injury. Anything else is out. */
const INJURY_SITES = ["official.nba.com", "www.nba.com", "www.espn.com", "www.rotowire.com"];

/**
 * One Grok lookup. Live box-score moments search X. Injuries search the
 * official report, ESPN, and RotoWire only. Null when XAI_API_KEY is not set.
 */
export async function lookUp(
  event: LiveEvent,
  slateDate: string,
  via: "x" | "official" = "x",
): Promise<Finding | null> {
  const xai = xaiProvider();
  if (!xai) return null;
  const shared = {
    model: xai(env.liveModel),
    prompt: event.detail,
    output: Output.object({ schema: findingSchema }),
  };
  const { output, sources } =
    via === "official"
      ? await generateText({
          ...shared,
          system: INJURY_PROMPT,
          tools: { web_search: xai.tools.webSearch({ allowedDomains: [...INJURY_SITES] }) },
        })
      : await generateText({
          ...shared,
          system: LIVE_PROMPT,
          tools: { x_search: xai.tools.xSearch({ fromDate: slateDate }) },
        });
  return { ...output, sources: sources.flatMap((s) => (s.sourceType === "url" ? [s.url] : [])) };
}
