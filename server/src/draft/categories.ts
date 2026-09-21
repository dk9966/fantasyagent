/**
 * Canonical 9-cat vocabulary for the draft brain. Yahoo and ESPN each spell
 * these differently; everything downstream speaks this one set.
 */

export const CATEGORIES = ["FG%", "FT%", "3PM", "PTS", "REB", "AST", "STL", "BLK", "TO"] as const;
export type Category = (typeof CATEGORIES)[number];

export const PERCENT_CATEGORIES: ReadonlySet<Category> = new Set<Category>(["FG%", "FT%"]);
export const NEGATIVE_CATEGORIES: ReadonlySet<Category> = new Set<Category>(["TO"]);

/** Attempt and make columns that back each percentage category. */
export const PERCENT_PARTS: Record<"FG%" | "FT%", { made: "FGM" | "FTM"; attempts: "FGA" | "FTA" }> = {
  "FG%": { made: "FGM", attempts: "FGA" },
  "FT%": { made: "FTM", attempts: "FTA" },
};

/**
 * Head-to-head variance fractions from "Static quantification of player value
 * for fantasy basketball" (arXiv 2307.02188, Table 8, 2022-23 data). Each is
 * the z-score denominator divided by the G-score denominator, so multiplying a
 * z-score by it yields a G-score that discounts volatile categories.
 */
export const G_FRACTION: Record<Category, number> = {
  STL: 0.44,
  "FG%": 0.56,
  "FT%": 0.58,
  TO: 0.62,
  PTS: 0.65,
  BLK: 0.68,
  REB: 0.69,
  "3PM": 0.72,
  AST: 0.75,
};

/** Per-game box line every projection source is normalized to. */
export type StatLine = {
  PTS: number;
  REB: number;
  AST: number;
  STL: number;
  BLK: number;
  TO: number;
  "3PM": number;
  FGM: number;
  FGA: number;
  FTM: number;
  FTA: number;
  MIN: number;
};

export const EMPTY_LINE: StatLine = {
  PTS: 0,
  REB: 0,
  AST: 0,
  STL: 0,
  BLK: 0,
  TO: 0,
  "3PM": 0,
  FGM: 0,
  FGA: 0,
  FTM: 0,
  FTA: 0,
  MIN: 0,
};

const YAHOO_TO_CANONICAL: Record<string, Category> = {
  "FG%": "FG%",
  "FT%": "FT%",
  "3PTM": "3PM",
  "3PM": "3PM",
  PTS: "PTS",
  REB: "REB",
  AST: "AST",
  ST: "STL",
  STL: "STL",
  BLK: "BLK",
  TO: "TO",
};

/** Map a league's Yahoo stat display names onto the canonical set, dropping anything unknown (GP, MIN, ...). */
export function leagueCategories(displayNames: string[]): Category[] {
  const out: Category[] = [];
  for (const name of displayNames) {
    const cat = YAHOO_TO_CANONICAL[name.toUpperCase()];
    if (cat && !out.includes(cat)) out.push(cat);
  }
  return out.length ? out : [...CATEGORIES];
}

export function rate(made: number, attempts: number): number {
  return attempts > 0 ? made / attempts : 0;
}

/** Scale counting stats and attempts; percentages follow automatically. */
export function scaleLine(line: StatLine, factor: number): StatLine {
  const out = { ...line };
  for (const key of Object.keys(out) as Array<keyof StatLine>) {
    out[key] = line[key] * factor;
  }
  return out;
}
