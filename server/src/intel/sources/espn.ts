import { createHash } from "node:crypto";
import config from "../sources.json" with { type: "json" };
import { playerNews } from "../../nba/espn.js";
import { clip, MINUTE, type RawItem, type Source } from "./types.js";

/**
 * ESPN's per-player overview carries headlines and RotoWire notes, the same
 * text Yahoo shows as player notes. Fetched for the top of the pool only.
 */
export const espnNews: Source = {
  id: "espn_players",
  cadenceMs: config.espn.cadenceMinutes * MINUTE,
  enabled: () => true,
  fetch: async (ctx) => {
    const items: RawItem[] = [];
    const players = ctx.pool.filter((p) => p.espnId).slice(0, config.espn.topPlayers);
    for (const player of players) {
      const news = await playerNews(player.espnId!, player.name, 5);
      for (const n of news) {
        const published = new Date(n.published);
        items.push({
          externalId: createHash("sha1").update(`${player.espnId}|${n.headline}`).digest("hex"),
          url: null,
          title: clip(`${player.name}: ${n.headline}`, 300),
          body: clip(n.description),
          author: "ESPN",
          publishedAt: Number.isNaN(published.getTime()) ? ctx.now : published,
        });
      }
    }
    return { items };
  },
};
