import config from "../sources.json" with { type: "json" };
import { log } from "../../log.js";
import { clip, MINUTE, type RawItem, type Source } from "./types.js";

const API = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed";
const MIN_LENGTH = 24;

type FeedResponse = {
  feed?: Array<{
    post?: {
      uri?: string;
      author?: { handle?: string; displayName?: string };
      record?: { text?: string; createdAt?: string };
      indexedAt?: string;
    };
  }>;
};

export async function authorPosts(handle: string, limit = 30): Promise<RawItem[]> {
  const url = `${API}?actor=${encodeURIComponent(handle)}&limit=${limit}&filter=posts_no_replies`;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`bluesky ${handle} returned ${res.status}`);
  const json = (await res.json()) as FeedResponse;
  const out: RawItem[] = [];
  for (const entry of json.feed ?? []) {
    const post = entry.post;
    const text = post?.record?.text?.trim() ?? "";
    if (!post?.uri || text.length < MIN_LENGTH) continue;
    const rkey = post.uri.split("/").pop() ?? "";
    const author = post.author?.handle ?? handle;
    out.push({
      externalId: post.uri,
      url: `https://bsky.app/profile/${author}/post/${rkey}`,
      title: clip(text.split("\n")[0] ?? text, 200),
      body: clip(text),
      author: post.author?.displayName || author,
      publishedAt: new Date(post.record?.createdAt ?? post.indexedAt ?? Date.now()),
    });
  }
  return out;
}

/** Beat writers and fantasy analysts, no key needed. Handles live in sources.json. */
export const bluesky: Source = {
  id: "bluesky",
  cadenceMs: config.bluesky.cadenceMinutes * MINUTE,
  enabled: () => config.bluesky.handles.length > 0,
  fetch: async () => {
    const items: RawItem[] = [];
    for (const handle of config.bluesky.handles) {
      try {
        items.push(...(await authorPosts(handle)));
      } catch (error) {
        log.warn("bluesky feed failed", { handle, error: String(error) });
      }
    }
    return { items };
  },
};
