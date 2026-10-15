/**
 * Wayback Machine captures of FantasyPros pages: preseason projections and ADP.
 * Pure parsers plus one polite fetcher; the caller decides where to cache.
 */
import type { StatLine } from "../../draft/categories.js";
import type { Snapshot } from "../types.js";

export type ArchivedPlayer = { name: string; team: string; rank: number };

export type ArchivedProjection = ArchivedPlayer & {
  gp: number;
  /** Per-game counting stats; FantasyPros publishes percentages but not attempts. */
  line: Pick<StatLine, "PTS" | "REB" | "AST" | "STL" | "BLK" | "TO" | "3PM" | "MIN">;
  fgPct: number;
  ftPct: number;
};

export type ArchivedAdp = ArchivedPlayer & { espn: number | null; yahoo: number | null };

const ENTITIES: Record<string, string> = { "&nbsp;": " ", "&#160;": " ", "&amp;": "&", "&#39;": "'", "&quot;": '"' };

function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&amp;|&#39;|&quot;/g, (e) => ENTITIES[e]!)
    .replace(/\s+/g, " ")
    .trim();
}

/** Table rows as cell text. Splits on `<tr` because some captures never close their rows. */
export function tableRows(html: string): string[][] {
  return html
    .split(/<tr\b/i)
    .slice(1)
    .map((row) => [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => text(m[1]!)));
}

/** "Joel Embiid (PHI - PF,C) DTD" to name and team. */
function playerCell(cell: string): { name: string; team: string } | null {
  const m = /^(.+?) \(([A-Z]+) - [^)]*\)/.exec(cell);
  return m ? { name: m[1]!, team: m[2]! } : null;
}

function num(cell: string | undefined): number {
  const value = Number((cell ?? "").replace(/,/g, ""));
  return Number.isFinite(value) ? value : 0;
}

function table(html: string, firstHeader: string): { header: string[]; rows: string[][] } {
  const rows = tableRows(html);
  const at = rows.findIndex((r) => r[0] === firstHeader);
  if (at < 0) throw new Error(`No table headed "${firstHeader}"`);
  return { header: rows[at]!, rows: rows.slice(at + 1) };
}

/** FantasyPros projections, as season totals or per-game averages, in page (rank) order. */
export function parseProjections(html: string, kind: "totals" | "average"): ArchivedProjection[] {
  const { header, rows } = table(html, "Player");
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`Projection table has no ${name} column`);
    return i;
  };
  const idx = {
    PTS: col("PTS"), REB: col("REB"), AST: col("AST"), BLK: col("BLK"), STL: col("STL"),
    FG: col("FG%"), FT: col("FT%"), "3PM": col("3PM"), GP: col("GP"), MIN: col("MIN"), TO: col("TO"),
  };
  const out: ArchivedProjection[] = [];
  for (const row of rows) {
    const who = playerCell(row[0] ?? "");
    const gp = num(row[idx.GP]);
    if (!who || gp <= 0) continue;
    const per = (i: number) => (kind === "totals" ? num(row[i]) / gp : num(row[i]));
    out.push({
      ...who,
      rank: out.length + 1,
      gp,
      line: {
        PTS: per(idx.PTS), REB: per(idx.REB), AST: per(idx.AST), STL: per(idx.STL), BLK: per(idx.BLK),
        TO: per(idx.TO), "3PM": per(idx["3PM"]), MIN: per(idx.MIN),
      },
      fgPct: num(row[idx.FG]),
      ftPct: num(row[idx.FT]),
    });
  }
  return out;
}

/** FantasyPros ADP page. Each row is rank, player, then one column per site (Yahoo, ESPN), then the average. */
export function parseAdp(html: string): ArchivedAdp[] {
  const { header, rows } = table(html, "Rank");
  const espn = header.indexOf("ESPN");
  const yahoo = header.indexOf("Yahoo");
  if (espn < 0) throw new Error("ADP table has no ESPN column");
  const column = (row: string[], i: number) => {
    const value = i < 0 ? 0 : num(row[i]);
    return value > 0 ? value : null;
  };
  const out: ArchivedAdp[] = [];
  for (const row of rows) {
    const who = playerCell(row[1] ?? "");
    if (!who) continue;
    out.push({ ...who, rank: out.length + 1, espn: column(row, espn), yahoo: column(row, yahoo) });
  }
  return out;
}

/**
 * Fill in the shot attempts FantasyPros leaves out. Points pin them down:
 * PTS = 2 FGM + 3PM + FTM, with FGM = FG% x FGA and FTA = ratio x FGA.
 */
export function withAttempts(p: ArchivedProjection, ftaPerFga: number): StatLine {
  const denom = 2 * p.fgPct + p.ftPct * ftaPerFga;
  const fga = denom > 0 ? Math.max(0, p.line.PTS - p.line["3PM"]) / denom : 0;
  const fta = fga * ftaPerFga;
  return { ...p.line, FGA: fga, FGM: fga * p.fgPct, FTA: fta, FTM: fta * p.ftPct };
}

const RETRIES = 4;

/** Raw capture (the `id_` form skips the Wayback toolbar). The archive rate-limits, so back off and retry. */
export async function fetchSnapshot(snapshot: Snapshot): Promise<string> {
  const url = `https://web.archive.org/web/${snapshot.capturedAt}id_/${snapshot.url}`;
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url).catch(() => null);
    if (res?.ok) return res.text();
    if (attempt >= RETRIES) throw new Error(`Wayback fetch failed (${res?.status ?? "network"}): ${url}`);
    await new Promise((r) => setTimeout(r, 5_000 * attempt));
  }
}
