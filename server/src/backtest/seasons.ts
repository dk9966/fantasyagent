import type { Season, Snapshot } from "./types.js";

const FP_TOTALS = "https://www.fantasypros.com/nba/projections/overall.php";
const FP_AVERAGES = "https://www.fantasypros.com/nba/projections/avg-overall.php";
const FP_ADP = "https://www.fantasypros.com/nba/adp/overall.php";

export type SeasonSource = {
  label: string;
  projections: Snapshot & { kind: "totals" | "average" };
  /** ESPN keeps past ADP except for the season it last reset. */
  adp: Snapshot | "espn";
};

/** Wayback captures of FantasyPros preseason projections, one per season. */
export const SEASONS: Record<Season, SeasonSource> = {
  2022: {
    label: "2021-22",
    projections: { url: FP_TOTALS, capturedAt: "20211017012110", kind: "totals" },
    adp: "espn",
  },
  2023: {
    label: "2022-23",
    projections: { url: FP_TOTALS, capturedAt: "20221002213733", kind: "totals" },
    adp: "espn",
  },
  2024: {
    label: "2023-24",
    projections: {
      url: FP_TOTALS,
      capturedAt: "20231205150732",
      kind: "totals",
      note: "Captured in December, but identical to the August 2024 capture, so never revised in-season",
    },
    adp: "espn",
  },
  2025: {
    label: "2024-25",
    projections: {
      url: FP_AVERAGES,
      capturedAt: "20250219024713",
      kind: "average",
      note: "Captured in February; the figures are unrevised preseason values (Embiid still at 63 games)",
    },
    adp: "espn",
  },
  2026: {
    label: "2025-26",
    projections: { url: FP_TOTALS, capturedAt: "20251011071156", kind: "totals" },
    adp: { url: FP_ADP, capturedAt: "20251005043523", note: "ESPN column" },
  },
};
