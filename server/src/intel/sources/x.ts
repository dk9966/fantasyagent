import config from "../sources.json" with { type: "json" };
import { env } from "../../env.js";
import { clip, MINUTE, type RawItem, type Source, type SourceContext } from "./types.js";

/**
 * X is pay-per-read ($0.005 a post), so this stays off until X_BEARER_TOKEN and
 * X_LIST_ID are set, reads one curated list, and stops at a daily cap.
 */
const API = "https://api.x.com/2";
const PAGE = 25;

type ListResponse = {
  data?: Array<{ id: string; text: string; created_at?: string; author_id?: string }>;
  includes?: { users?: Array<{ id: string; username: string; name?: string }> };
  meta?: { newest_id?: string };
};

function dayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function readsLeft(meta: Record<string, unknown>, now: Date, cap: number): number {
  const day = String(meta.day ?? "");
  const used = day === dayKey(now) ? Number(meta.reads ?? 0) : 0;
  return Math.max(0, cap - used);
}

export const xList: Source = {
  id: "x",
  cadenceMs: config.x.cadenceMinutes * MINUTE,
  enabled: () => Boolean(env.xBearerToken && env.xListId),
  fetch: async (ctx: SourceContext) => {
    const left = readsLeft(ctx.meta, ctx.now, env.xDailyReadCap || config.x.dailyReadCap);
    const max = Math.min(PAGE, left);
    if (max < 5) return { items: [], meta: ctx.meta };

    const params = new URLSearchParams({
      max_results: String(max),
      "tweet.fields": "created_at,author_id",
      expansions: "author_id",
      "user.fields": "username,name",
    });
    if (typeof ctx.meta.sinceId === "string") params.set("since_id", ctx.meta.sinceId);
    const res = await fetch(`${API}/lists/${env.xListId}/tweets?${params}`, {
      headers: { Authorization: `Bearer ${env.xBearerToken}` },
    });
    if (!res.ok) throw new Error(`x list returned ${res.status}`);
    const json = (await res.json()) as ListResponse;
    const users = new Map((json.includes?.users ?? []).map((u) => [u.id, u]));
    const items: RawItem[] = (json.data ?? []).map((t) => {
      const user = users.get(t.author_id ?? "");
      return {
        externalId: t.id,
        url: user ? `https://x.com/${user.username}/status/${t.id}` : null,
        title: clip(t.text.split("\n")[0] ?? t.text, 200),
        body: clip(t.text),
        author: user?.name || user?.username || null,
        publishedAt: new Date(t.created_at ?? ctx.now),
      };
    });
    const sameDay = String(ctx.meta.day ?? "") === dayKey(ctx.now);
    return {
      items,
      meta: {
        day: dayKey(ctx.now),
        reads: (sameDay ? Number(ctx.meta.reads ?? 0) : 0) + items.length,
        sinceId: json.meta?.newest_id ?? ctx.meta.sinceId,
      },
    };
  },
};
