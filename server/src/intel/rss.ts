import { XMLParser } from "fast-xml-parser";

/** One feed entry, RSS 2.0 or Atom, normalized. */
export type FeedEntry = {
  id: string;
  title: string;
  link: string | null;
  body: string;
  author: string | null;
  publishedAt: Date | null;
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  cdataPropName: "#cdata",
  trimValues: true,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asList(value: unknown): unknown[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (isRecord(value)) return textOf(value["#cdata"] ?? value["#text"] ?? "");
  return "";
}

function dateOf(value: unknown): Date | null {
  const raw = textOf(value);
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#32;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function atomLink(entry: Record<string, unknown>): string | null {
  const links = asList(entry.link).filter(isRecord);
  const alternate = links.find((l) => !l["@_rel"] || l["@_rel"] === "alternate") ?? links[0];
  return alternate ? String(alternate["@_href"] ?? "") || null : null;
}

export function parseFeed(xml: string): FeedEntry[] {
  const doc = parser.parse(xml) as Record<string, unknown>;
  const rss = isRecord(doc.rss) ? doc.rss : null;
  const channel = rss && isRecord(rss.channel) ? rss.channel : null;
  if (channel) {
    return asList(channel.item)
      .filter(isRecord)
      .map((item) => {
        const link = textOf(item.link) || null;
        return {
          id: textOf(item.guid) || link || textOf(item.title),
          title: stripHtml(textOf(item.title)),
          link,
          body: stripHtml(textOf(item.description) || textOf(item["content:encoded"])),
          author: textOf(item.author) || textOf(item["dc:creator"]) || textOf(item.source) || null,
          publishedAt: dateOf(item.pubDate) ?? dateOf(item["dc:date"]),
        };
      });
  }
  const feed = isRecord(doc.feed) ? doc.feed : null;
  if (feed) {
    return asList(feed.entry)
      .filter(isRecord)
      .map((entry) => {
        const link = atomLink(entry);
        const author = isRecord(entry.author) ? textOf(entry.author.name) : textOf(entry.author);
        return {
          id: textOf(entry.id) || link || textOf(entry.title),
          title: stripHtml(textOf(entry.title)),
          link,
          body: stripHtml(textOf(entry.content) || textOf(entry.summary)),
          author: author || null,
          publishedAt: dateOf(entry.published) ?? dateOf(entry.updated),
        };
      });
  }
  return [];
}

export async function fetchFeed(url: string, userAgent = "fantasyagent/1.0"): Promise<FeedEntry[]> {
  const res = await fetch(url, { headers: { "User-Agent": userAgent, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" } });
  if (!res.ok) throw new Error(`feed ${url} returned ${res.status}`);
  return parseFeed(await res.text());
}
