import { desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { intelItems, intelSources, playerIntel, playerProjections } from "../db/schema.js";
import { env } from "../env.js";
import { resolveModel } from "../llm/model.js";
import { log } from "../log.js";
import { adjustmentOf, extractFacts, mentionFacts, type ExtractInput } from "./extract.js";
import { latestForecasts } from "../forecast/service.js";
import { normalizeName } from "../nba/espn.js";
import { PlayerIndex } from "./match.js";
import { bluesky } from "./sources/bluesky.js";
import { espnNews } from "./sources/espn.js";
import { googleNews, googleNewsPlayers, reddit, rotowire } from "./sources/feeds.js";
import type { PoolPlayer, Source } from "./sources/types.js";
import { xList } from "./sources/x.js";

export const SOURCES: Source[] = [rotowire, espnNews, googleNews, googleNewsPlayers, reddit, bluesky, xList];

/** Items per extraction run and per model call. */
const EXTRACT_LIMIT = 100;
const BATCH = 25;
/** Ignore items older than this on first sight; the draft cares about now. */
const MAX_ITEM_AGE_DAYS = 21;

type PoolRow = PoolPlayer & { key: string };

async function draftPool(): Promise<PoolRow[]> {
  const latest = await db
    .select({ season: sql<string>`max(${playerProjections.season})` })
    .from(playerProjections)
    .then((rows) => rows[0]?.season);
  if (!latest) return [];
  const rows = await db
    .select({
      playerKey: playerProjections.playerKey,
      name: playerProjections.name,
      team: playerProjections.team,
      espnId: playerProjections.espnId,
      adp: playerProjections.adp,
    })
    .from(playerProjections)
    .where(eq(playerProjections.season, latest));
  return rows.map((r) => ({ ...r, key: r.playerKey }));
}

async function forecastPool(): Promise<PoolRow[]> {
  const latest = await latestForecasts();
  return (latest?.players ?? []).map((p) => ({
    playerKey: p.playerKey,
    key: p.playerKey,
    name: p.name,
    team: p.team,
    espnId: p.playerKey.replace(/^espn\./, ""),
    adp: p.marketRank,
  }));
}

/** Draft board players first, then forecast players the board does not have, by market. */
async function currentPool(): Promise<PoolRow[]> {
  const draft = await draftPool();
  const ids = new Set(draft.map((p) => p.espnId).filter(Boolean));
  const names = new Set(draft.map((p) => normalizeName(p.name)));
  const extra = (await forecastPool()).filter((p) => !ids.has(p.espnId) && !names.has(normalizeName(p.name)));
  return [...draft, ...extra].sort((a, b) => (a.adp ?? Number.POSITIVE_INFINITY) - (b.adp ?? Number.POSITIVE_INFINITY));
}

async function sourceState(id: string) {
  const row = await db.select().from(intelSources).where(eq(intelSources.source, id)).then((rows) => rows[0]);
  return row ?? { source: id, lastFetchedAt: null, cursor: null, meta: {} as Record<string, unknown> };
}

/** Fetch every source that is due, store new items, remember when we ran. */
export async function fetchDueSources(now = new Date()): Promise<Record<string, number>> {
  const pool = await currentPool();
  const cutoff = now.getTime() - MAX_ITEM_AGE_DAYS * 24 * 60 * 60 * 1000;
  const inserted: Record<string, number> = {};

  for (const source of SOURCES) {
    if (!source.enabled()) continue;
    const state = await sourceState(source.id);
    const due = !state.lastFetchedAt || now.getTime() - state.lastFetchedAt.getTime() >= source.cadenceMs;
    if (!due) continue;

    let count = 0;
    let meta = state.meta;
    try {
      const result = await source.fetch({ now, pool, meta: state.meta });
      meta = result.meta ?? state.meta;
      const fresh = result.items.filter((i) => i.publishedAt.getTime() >= cutoff);
      if (fresh.length) {
        const rows = await db
          .insert(intelItems)
          .values(fresh.map((i) => ({ source: source.id, ...i })))
          .onConflictDoNothing()
          .returning({ id: intelItems.id });
        count = rows.length;
      }
    } catch (error) {
      log.warn("intel source failed", { source: source.id, error: String(error) });
    }
    await db
      .insert(intelSources)
      .values({ source: source.id, lastFetchedAt: now, meta })
      .onConflictDoUpdate({ target: intelSources.source, set: { lastFetchedAt: now, meta } });
    inserted[source.id] = count;
  }
  return inserted;
}

/** Turn unprocessed items into per-player facts. Uses the small model when configured, name matching otherwise. */
export async function extractPending(limit = EXTRACT_LIMIT): Promise<{ items: number; facts: number }> {
  const pending = await db
    .select()
    .from(intelItems)
    .where(isNull(intelItems.processedAt))
    .orderBy(desc(intelItems.publishedAt))
    .limit(limit);
  if (!pending.length) return { items: 0, facts: 0 };

  const pool = await currentPool();
  const index = new PlayerIndex(pool);
  const model = resolveModel(env.llmModelSmall);
  let facts = 0;

  for (let start = 0; start < pending.length; start += BATCH) {
    const batch = pending.slice(start, start + BATCH);
    const inputs: ExtractInput[] = batch.map((item, i) => ({
      index: i,
      source: item.source,
      title: item.title,
      body: item.body,
      publishedAt: item.publishedAt.toISOString(),
    }));

    let extracted;
    try {
      extracted = model ? await extractFacts(inputs, model) : mentionFacts(inputs, index);
    } catch (error) {
      log.warn("intel extraction failed; falling back to mentions", { error: String(error) });
      extracted = mentionFacts(inputs, index);
    }

    const rows = extracted.flatMap((fact) => {
      const item = batch[fact.itemIndex];
      const player = index.find(fact.playerName, fact.team);
      if (!item || !player) return [];
      return [
        {
          itemId: item.id,
          playerKey: player.playerKey,
          playerName: player.name,
          kind: fact.kind,
          direction: fact.direction,
          magnitude: fact.magnitude,
          adjustment: adjustmentOf(fact) as Record<string, unknown>,
          summary: fact.summary,
          confidence: fact.confidence,
          publishedAt: item.publishedAt,
        },
      ];
    });
    if (rows.length) await db.insert(playerIntel).values(rows);
    facts += rows.length;
    await db
      .update(intelItems)
      .set({ processedAt: new Date() })
      .where(inArray(intelItems.id, batch.map((b) => b.id)));
  }
  return { items: pending.length, facts };
}

export async function runIntelIngest(): Promise<Record<string, unknown>> {
  const fetched = await fetchDueSources();
  const extracted = await extractPending();
  return { fetched, extracted };
}

export type IntelBullet = {
  id: string;
  kind: string;
  direction: string;
  magnitude: number;
  summary: string;
  confidence: number;
  source: string;
  url: string | null;
  title: string;
  publishedAt: Date;
};

/** Latest facts per player for a set of players, newest first. */
export async function intelFor(playerKeys: string[], perPlayer = 3): Promise<Map<string, IntelBullet[]>> {
  const out = new Map<string, IntelBullet[]>();
  if (!playerKeys.length) return out;
  const rows = await db
    .select({
      id: playerIntel.id,
      playerKey: playerIntel.playerKey,
      kind: playerIntel.kind,
      direction: playerIntel.direction,
      magnitude: playerIntel.magnitude,
      summary: playerIntel.summary,
      confidence: playerIntel.confidence,
      source: intelItems.source,
      url: intelItems.url,
      title: intelItems.title,
      publishedAt: playerIntel.publishedAt,
    })
    .from(playerIntel)
    .innerJoin(intelItems, eq(intelItems.id, playerIntel.itemId))
    .where(inArray(playerIntel.playerKey, playerKeys))
    .orderBy(desc(playerIntel.publishedAt));
  for (const row of rows) {
    const list = out.get(row.playerKey) ?? [];
    if (list.length >= perPlayer) continue;
    list.push(row);
    out.set(row.playerKey, list);
  }
  return out;
}

export async function recentIntel(limit = 30): Promise<Array<IntelBullet & { playerKey: string; playerName: string }>> {
  return db
    .select({
      id: playerIntel.id,
      playerKey: playerIntel.playerKey,
      playerName: playerIntel.playerName,
      kind: playerIntel.kind,
      direction: playerIntel.direction,
      magnitude: playerIntel.magnitude,
      summary: playerIntel.summary,
      confidence: playerIntel.confidence,
      source: intelItems.source,
      url: intelItems.url,
      title: intelItems.title,
      publishedAt: playerIntel.publishedAt,
    })
    .from(playerIntel)
    .innerJoin(intelItems, eq(intelItems.id, playerIntel.itemId))
    .orderBy(desc(playerIntel.publishedAt))
    .limit(limit);
}
