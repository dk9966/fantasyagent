import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { foldAdjustments } from "../src/intel/adjustments.ts";
import { adjustmentOf, extractFacts, mentionFacts, type ExtractInput } from "../src/intel/extract.ts";
import { PlayerIndex } from "../src/intel/match.ts";
import { parseFeed, stripHtml } from "../src/intel/rss.ts";
import { googleNewsUrl } from "../src/intel/sources/feeds.ts";
import { readsLeft } from "../src/intel/sources/x.ts";

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>RotoWire.com Latest NBA News</title>
<item>
  <guid>nba532620</guid>
  <title>Saddiq Bey: Inks three-year extension with Pelicans</title>
  <link>https://www.rotowire.com//basketball/player/saddiq-bey-5182</link>
  <description>Bey agreed to a three-year, $55.5 million contract extension with New Orleans on Thursday, Shams Charania of ESPN reports.

        Visit RotoWire.com for more analysis on this update.</description>
  <pubDate>Thu, 17 Sep 2026 3:24:00 PM PDT</pubDate>
</item>
<item><guid>nba1</guid><title><![CDATA[Kawhi Leonard: Cleared &amp; ready]]></title><link>https://x.test/1</link><description><![CDATA[<p>Leonard is a <b>full go</b>.</p>]]></description><pubDate>garbage</pubDate></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Fantasy Basketball</title>
<entry><author><name>/u/someone</name></author><content type="html">&lt;div&gt;&lt;p&gt;Is Jalen Johnson a top-20 pick?&lt;/p&gt;&lt;/div&gt;</content><id>t3_abc</id><link href="https://www.reddit.com/r/fantasybball/comments/abc/" /><updated>2026-09-18T01:02:03+00:00</updated><title>Jalen Johnson value check</title></entry>
</feed>`;

describe("parseFeed", () => {
  it("reads RSS 2.0 items with guid, link, body and date", () => {
    const [bey, kawhi] = parseFeed(RSS);
    assert.equal(bey?.id, "nba532620");
    assert.equal(bey?.title, "Saddiq Bey: Inks three-year extension with Pelicans");
    assert.ok(bey?.body.startsWith("Bey agreed to a three-year"));
    assert.equal(bey?.publishedAt?.toISOString(), "2026-09-17T22:24:00.000Z");
    assert.equal(kawhi?.title, "Kawhi Leonard: Cleared & ready");
    assert.equal(kawhi?.body, "Leonard is a full go .");
    assert.equal(kawhi?.publishedAt, null);
  });

  it("reads Atom entries", () => {
    const [entry] = parseFeed(ATOM);
    assert.equal(entry?.id, "t3_abc");
    assert.equal(entry?.link, "https://www.reddit.com/r/fantasybball/comments/abc/");
    assert.equal(entry?.author, "/u/someone");
    assert.equal(entry?.body, "Is Jalen Johnson a top-20 pick?");
    assert.equal(entry?.publishedAt?.toISOString(), "2026-09-18T01:02:03.000Z");
  });

  it("strips html and entities", () => {
    assert.equal(stripHtml("<p>a &amp; b</p><br/>c"), "a & b\nc");
  });

  it("builds Google News search urls", () => {
    assert.ok(googleNewsUrl('"fantasy basketball" when:2d').startsWith("https://news.google.com/rss/search?q=%22fantasy"));
  });
});

describe("PlayerIndex", () => {
  const index = new PlayerIndex([
    { key: "a", name: "Jalen Johnson", team: "ATL" },
    { key: "b", name: "Jalen Green", team: "PHX" },
    { key: "c", name: "Cameron Johnson", team: "DEN" },
    { key: "d", name: "Giannis Antetokounmpo", team: "MIL" },
    { key: "e", name: "Nikola Jokić", team: "DEN" },
  ]);

  it("matches full names, ignoring accents and suffixes", () => {
    assert.equal(index.find("Nikola Jokic")?.key, "e");
    assert.equal(index.find("Jalen Johnson Jr.")?.key, "a");
  });

  it("uses the team to break ties and refuses ambiguous last names", () => {
    assert.equal(index.find("Johnson"), null);
    assert.equal(index.find("Johnson", "ATL")?.key, "a");
    assert.equal(index.find("Antetokounmpo")?.key, "d");
  });

  it("finds every player mentioned in a text", () => {
    const hits = index.mentioned("Jalen Green and Cameron Johnson both looked good; jalen johnson sat.");
    assert.deepEqual(hits.map((h) => h.key).sort(), ["a", "b", "c"]);
  });
});

describe("foldAdjustments", () => {
  const day = (n: number) => new Date(2026, 8, n);
  it("lets the latest injury fact supersede older ones and sums minutes shifts", () => {
    const folded = foldAdjustments([
      { playerKey: "p", kind: "injury", direction: "down", adjustment: { gamesOut: 20 }, confidence: 0.9, publishedAt: day(1) },
      { playerKey: "p", kind: "injury", direction: "up", adjustment: {}, confidence: 0.9, publishedAt: day(10) },
      { playerKey: "p", kind: "role", direction: "up", adjustment: { minutesShift: 0.1 }, confidence: 0.5, publishedAt: day(5) },
      { playerKey: "p", kind: "minutes", direction: "up", adjustment: { minutesShift: 0.1 }, confidence: 1, publishedAt: day(6) },
      { playerKey: "q", kind: "injury", direction: "down", adjustment: { outForSeason: true }, confidence: 0.4, publishedAt: day(6) },
    ]);
    const p = folded.get("p")!;
    assert.equal(p.gamesOut, undefined, "the later 'cleared' fact cancels the games-out");
    assert.ok(Math.abs((p.minutesShift ?? 0) - 0.15) < 1e-9);
    assert.equal(folded.get("q"), undefined, "low-confidence facts do not move numbers");
  });
});

const items: ExtractInput[] = [
  { index: 0, source: "rotowire", title: "Jalen Johnson: Out six weeks", body: "Johnson will miss about six weeks with a sprained ankle.", publishedAt: "2026-09-18T00:00:00Z" },
  { index: 1, source: "reddit", title: "League promo", body: "Join my league!", publishedAt: "2026-09-18T00:00:00Z" },
];

function mockModel(json: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: json }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 20, text: 20, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

describe("extraction", () => {
  it("validates model output against the schema and maps it to a bounded adjustment", async () => {
    const facts = await extractFacts(
      items,
      mockModel(
        JSON.stringify({
          facts: [
            {
              itemIndex: 0,
              playerName: "Jalen Johnson",
              team: "ATL",
              kind: "injury",
              direction: "down",
              magnitude: 0.6,
              gamesOut: 21,
              minutesShift: null,
              outForSeason: false,
              summary: "Out about six weeks with a sprained ankle.",
              confidence: 0.9,
            },
            { itemIndex: 7, playerName: "Nobody", team: null, kind: "mention", direction: "neutral", magnitude: 0, gamesOut: null, minutesShift: null, outForSeason: false, summary: "x", confidence: 0.1 },
          ],
        }),
      ),
    );
    assert.equal(facts.length, 1, "facts pointing outside the batch are dropped");
    assert.deepEqual(adjustmentOf(facts[0]!), { gamesOut: 21 });
  });

  it("falls back to name mentions with no numeric effect", () => {
    const index = new PlayerIndex([{ key: "a", name: "Jalen Johnson", team: "ATL" }]);
    const facts = mentionFacts(items, index);
    assert.equal(facts.length, 1);
    assert.equal(facts[0]?.kind, "mention");
    assert.deepEqual(adjustmentOf(facts[0]!), {});
  });
});

describe("x read budget", () => {
  it("resets the daily counter on a new day", () => {
    const today = new Date("2026-09-18T12:00:00Z");
    assert.equal(readsLeft({ day: "2026-09-18", reads: 280 }, today, 300), 20);
    assert.equal(readsLeft({ day: "2026-09-17", reads: 280 }, today, 300), 300);
    assert.equal(readsLeft({}, today, 300), 300);
  });
});
