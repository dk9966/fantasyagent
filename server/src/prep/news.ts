import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { clampShift, SEASON_GAMES } from "../projections/blend.js";

/**
 * Per-player research written before the draft: a summary, sources, and a
 * bounded adjustment relative to Yahoo's projection. One file per research
 * batch (`batch-*.json`); a player missing from every batch simply has none.
 */
const MAX_GAMES_ADDED = 25;

const NewsItem = z.object({
  date: z.string().nullable(),
  source: z.string(),
  title: z.string(),
  url: z.string(),
  takeaway: z.string(),
});

const PlayerNewsSchema = z.object({
  yahooId: z.string(),
  name: z.string(),
  status: z.enum(["healthy", "day-to-day", "injured", "out-for-season", "suspended", "unknown"]).catch("unknown"),
  outlook: z.enum(["up", "down", "neutral"]).catch("neutral"),
  summary: z.string(),
  reddit: z.string().nullable().catch(null),
  items: z.array(NewsItem).catch([]),
  adjustment: z.object({
    games: z.number().transform((g) => Math.round(Math.max(-SEASON_GAMES, Math.min(MAX_GAMES_ADDED, g)))),
    minutesShift: z.number().transform(clampShift),
    confidence: z.enum(["low", "medium", "high"]).catch("low"),
  }),
  adjustmentReason: z.string(),
});

export type PlayerNews = z.infer<typeof PlayerNewsSchema>;

export async function loadNews(dir: string): Promise<Map<string, PlayerNews>> {
  const files = (await readdir(dir).catch(() => [])).filter((f) => /^batch-.*\.json$/.test(f)).sort();
  const out = new Map<string, PlayerNews>();
  for (const file of files) {
    const rows: unknown = JSON.parse(await readFile(join(dir, file), "utf8"));
    for (const row of Array.isArray(rows) ? rows : []) {
      const parsed = PlayerNewsSchema.safeParse(row);
      if (parsed.success) out.set(parsed.data.yahooId, parsed.data);
    }
  }
  return out;
}
