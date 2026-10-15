/**
 * RSS-backed sources: RotoWire player news, Google News searches, and the
 * r/fantasybball front page. All keyless; Reddit allows one request a minute
 * per IP, so it is a single bundled request on a slow cadence.
 */
import config from "../sources.json" with { type: "json" };
import { fetchFeed, type FeedEntry } from "../rss.js";
import { clip, MINUTE, type RawItem, type Source, type SourceContext } from "./types.js";

export const USER_AGENT = "fantasyagent/1.0 (personal fantasy basketball manager)";

function toItem(entry: FeedEntry, fallbackDate: Date): RawItem | null {
  if (!entry.title) return null;
  return {
    externalId: entry.id,
    url: entry.link,
    title: clip(entry.title, 300),
    body: clip(entry.body),
    author: entry.author,
    publishedAt: entry.publishedAt ?? fallbackDate,
  };
}

function items(entries: FeedEntry[], now: Date): RawItem[] {
  return entries.map((e) => toItem(e, now)).filter((i): i is RawItem => Boolean(i));
}

export const rotowire: Source = {
  id: "rotowire",
  cadenceMs: config.rotowire.cadenceMinutes * MINUTE,
  enabled: () => true,
  fetch: async (ctx) => ({ items: items(await fetchFeed(config.rotowire.url, USER_AGENT), ctx.now) }),
};

export const reddit: Source = {
  id: "reddit",
  cadenceMs: config.reddit.cadenceMinutes * MINUTE,
  enabled: () => true,
  fetch: async (ctx) => ({ items: items(await fetchFeed(config.reddit.url, USER_AGENT), ctx.now) }),
};

export function googleNewsUrl(query: string): string {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
}

async function googleQueries(queries: string[], ctx: SourceContext): Promise<RawItem[]> {
  const out: RawItem[] = [];
  for (const query of queries) {
    try {
      out.push(...items(await fetchFeed(googleNewsUrl(query), USER_AGENT), ctx.now));
    } catch {
      // One failed query must not sink the batch; the next cadence retries it.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return out;
}

export const googleNews: Source = {
  id: "googlenews",
  cadenceMs: config.googleNews.cadenceMinutes * MINUTE,
  enabled: () => true,
  fetch: async (ctx) => ({ items: await googleQueries(config.googleNews.queries, ctx) }),
};

/** One search per top player, once a day. Keeps coverage on the names that decide a draft. */
export const googleNewsPlayers: Source = {
  id: "googlenews_players",
  cadenceMs: config.googleNews.perPlayerCadenceMinutes * MINUTE,
  enabled: () => true,
  fetch: async (ctx) => {
    const queries = ctx.pool.slice(0, config.googleNews.perPlayerTop).map((p) => `"${p.name}" NBA when:7d`);
    return { items: await googleQueries(queries, ctx) };
  },
};
