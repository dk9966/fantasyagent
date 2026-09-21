/**
 * Punt builds: which categories to concede, how well each build fits the
 * roster so far and the board that is left, and how hard to lean into it.
 */
import type { BoardPlayer } from "./board.js";
import { type Category } from "./categories.js";
import { sumScores, valueUnder, type CategoryScores } from "./value.js";

export type Build = { id: string; punt: Category[] };

const SINGLES: Category[][] = [["FG%"], ["FT%"], ["3PM"], ["PTS"], ["REB"], ["AST"], ["STL"], ["BLK"], ["TO"]];
/** Pairings that reinforce each other rather than fight (Hashtag Basketball, SportsEthos, NBC punt guides). */
const COMBOS: Category[][] = [
  ["FG%", "REB"],
  ["AST", "STL"],
  ["BLK", "FG%"],
  ["PTS", "FT%"],
  ["FT%", "TO"],
  ["FG%", "FT%", "TO"],
];

export function buildId(punt: Category[]): string {
  return punt.length ? `punt:${[...punt].sort().join("+")}` : "balanced";
}

export function buildLabel(build: Build): string {
  return build.punt.length ? `Punt ${build.punt.join(" + ")}` : "Balanced";
}

/** Every build the league's categories allow. */
export function candidateBuilds(categories: Category[]): Build[] {
  const allowed = (punt: Category[]) => punt.every((c) => categories.includes(c));
  return [[], ...SINGLES, ...COMBOS].filter(allowed).map((punt) => ({ id: buildId(punt), punt }));
}

/** A category conceded has to be earned back in the others. */
export const PUNT_PENALTY = 1.5;
/** ADP slack: a player whose ADP is this many picks before our slot might still fall. */
const ADP_SLACK = 2;

export function playerValue(player: BoardPlayer, punt: ReadonlySet<Category>, categories: Category[]): number {
  return valueUnder(player.scores, punt, categories) * player.availability;
}

export type BuildFit = {
  build: Build;
  fit: number;
  rosterStrength: number;
  simulatedValue: number;
  /** Available players whose value rises most under this build. */
  anchors: BoardPlayer[];
};

/**
 * Fit = strength of what we already have in the surviving categories, plus a
 * greedy simulation of our remaining picks taking the best player likely to be
 * on the board at each, minus a penalty per punted category.
 */
export function buildFit(opts: {
  build: Build;
  categories: Category[];
  roster: CategoryScores[];
  available: BoardPlayer[];
  remainingPicks: number[];
}): BuildFit {
  const punt = new Set(opts.build.punt);
  const rosterStrength = valueUnder(sumScores(opts.roster), punt, opts.categories);

  const ranked = [...opts.available]
    .map((p) => ({ p, v: playerValue(p, punt, opts.categories) }))
    .sort((a, b) => b.v - a.v);
  const taken = new Set<string>();
  let simulatedValue = 0;
  for (const pick of opts.remainingPicks) {
    const choice = ranked.find(
      ({ p }) => !taken.has(p.playerKey) && (p.adp == null || p.adp >= pick - ADP_SLACK),
    );
    if (!choice) continue;
    taken.add(choice.p.playerKey);
    simulatedValue += choice.v;
  }

  const balanced = new Set<Category>();
  const anchors = [...opts.available]
    .map((p) => ({ p, lift: playerValue(p, punt, opts.categories) - playerValue(p, balanced, opts.categories) }))
    .filter(({ lift }) => lift > 0)
    .sort((a, b) => b.lift - a.lift)
    .slice(0, 4)
    .map(({ p }) => p);

  return {
    build: opts.build,
    fit: rosterStrength + simulatedValue - PUNT_PENALTY * opts.build.punt.length,
    rosterStrength,
    simulatedValue,
    anchors,
  };
}

/** How hard to lean into the leading build. High early means hedge; near zero means commit. */
export function temperature(round: number): number {
  if (round <= 3) return 3;
  if (round <= 7) return 1;
  return 0.25;
}

/** Softmax over fit. A committed build id gets weight 1. */
export function buildWeights(fits: BuildFit[], round: number, committed: string | null): Map<string, number> {
  const weights = new Map<string, number>();
  if (!fits.length) return weights;
  if (committed && fits.some((f) => f.build.id === committed)) {
    for (const f of fits) weights.set(f.build.id, f.build.id === committed ? 1 : 0);
    return weights;
  }
  const t = temperature(round);
  const max = Math.max(...fits.map((f) => f.fit));
  const exps = fits.map((f) => Math.exp((f.fit - max) / t));
  const total = exps.reduce((a, b) => a + b, 0);
  fits.forEach((f, i) => weights.set(f.build.id, exps[i]! / total));
  return weights;
}

/** Build-weighted value of a player: what he is worth to us given how committed we are. */
export function blendedValue(player: BoardPlayer, fits: BuildFit[], weights: Map<string, number>, categories: Category[]): number {
  let total = 0;
  for (const f of fits) {
    const w = weights.get(f.build.id) ?? 0;
    if (w === 0) continue;
    total += w * playerValue(player, new Set(f.build.punt), categories);
  }
  return total;
}
