import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { Adjustment } from "../projections/blend.js";
import type { PlayerIndex } from "./match.js";

export const INTEL_KINDS = [
  "injury",
  "role",
  "minutes",
  "trade",
  "coach_quote",
  "ranking",
  "sleeper",
  "bust",
  "contract",
  "mention",
] as const;
export type IntelKind = (typeof INTEL_KINDS)[number];

export const factSchema = z.object({
  itemIndex: z.number().int().min(0),
  playerName: z.string().min(2).max(80),
  team: z.string().max(8).nullable(),
  kind: z.enum(INTEL_KINDS),
  direction: z.enum(["up", "down", "neutral"]),
  magnitude: z.number().min(0).max(1),
  gamesOut: z.number().int().min(0).max(82).nullable(),
  minutesShift: z.number().min(-0.3).max(0.3).nullable(),
  outForSeason: z.boolean(),
  summary: z.string().max(220),
  confidence: z.number().min(0).max(1),
});

export const extractionSchema = z.object({ facts: z.array(factSchema).max(80) });
export type ExtractedFact = z.infer<typeof factSchema>;

export type ExtractInput = {
  index: number;
  source: string;
  title: string;
  body: string;
  publishedAt: string;
};

const SYSTEM_PROMPT = `You read NBA news and fantasy basketball analysis and turn it into structured facts about individual players for a fantasy draft in a 9-category head-to-head league (FG%, FT%, 3PM, PTS, REB, AST, STL, BLK, TO).

For each item, emit zero or more facts. One fact per player per item. Skip items with no fantasy-relevant information (league promos, memes, ticket sales, non-NBA sports).

Field rules:
- playerName: the player's full name as written. team: NBA team abbreviation if stated, else null.
- kind: injury (health, surgery, rehab, timeline), role (starter/bench, position change, usage), minutes (explicit minutes expectations), trade (traded or signed elsewhere), coach_quote (coach or front office on role/minutes), ranking (an analyst's rank, tier, or ADP note), sleeper, bust, contract (extension, holdout), mention (named without any of the above).
- direction: up if fantasy value should rise, down if it should fall, neutral otherwise.
- magnitude: how much value moves, 0 to 1. A season-ending injury is 1. A lukewarm ranking note is 0.1.
- gamesOut: only for injury facts with a concrete timeline. Convert weeks to games at about 3.5 games per week. Null if unknown.
- minutesShift: only when the text supports a concrete change in playing time. +0.1 means about 10% more minutes. Null otherwise.
- outForSeason: true only when the text says the player will miss the whole season.
- summary: one plain sentence a manager could read on a draft board. No hype.
- confidence: how sure you are the fact is real and current. Rumors and speculation stay under 0.5.
Return only facts you can support from the text.`;

export async function extractFacts(items: ExtractInput[], model: LanguageModel): Promise<ExtractedFact[]> {
  if (!items.length) return [];
  const { output } = await generateText({
    model,
    system: SYSTEM_PROMPT,
    prompt: JSON.stringify(items),
    output: Output.object({ schema: extractionSchema }),
    temperature: 0,
  });
  return output.facts.filter((f) => f.itemIndex < items.length);
}

/** Round-up articles name many players; without a model we attribute to a few at most. */
const MAX_BODY_MENTIONS = 3;

/**
 * No model configured: still surface who each item is about, with no numeric
 * effect, so the board can show headlines per player. Names in the title win;
 * body mentions are a capped fallback.
 */
export function mentionFacts<T extends { key: string; name: string; team: string }>(
  items: ExtractInput[],
  index: PlayerIndex<T>,
): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const item of items) {
    const inTitle = index.mentioned(item.title);
    const players = inTitle.length ? inTitle : index.mentioned(item.body).slice(0, MAX_BODY_MENTIONS);
    for (const player of players) {
      out.push({
        itemIndex: item.index,
        playerName: player.name,
        team: player.team,
        kind: "mention",
        direction: "neutral",
        magnitude: 0,
        gamesOut: null,
        minutesShift: null,
        outForSeason: false,
        summary: item.title,
        confidence: 0.3,
      });
    }
  }
  return out;
}

export function adjustmentOf(fact: ExtractedFact): Adjustment {
  const out: Adjustment = {};
  if (fact.outForSeason) out.outForSeason = true;
  if (fact.gamesOut) out.gamesOut = fact.gamesOut;
  if (fact.minutesShift) out.minutesShift = fact.minutesShift;
  return out;
}
