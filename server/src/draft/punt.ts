/**
 * Punt builds: which categories to concede, and how each one fares against
 * this room. A build is a plan for our remaining picks; its fit is our chance
 * of winning a week once the draft is played out under it. Conceding a
 * category costs exactly what it costs in matchups, so there is no set penalty.
 */
import type { BoardPlayer } from "./board.js";
import type { Category } from "./categories.js";
import { outlook, playOut, type Room } from "./field.js";
import { valueUnder } from "./value.js";

export type Build = { id: string; punt: Category[] };

const SINGLES: Category[][] = [["FG%"], ["FT%"], ["3PM"], ["PTS"], ["REB"], ["AST"], ["STL"], ["BLK"], ["TO"]];
/** Pairings that reinforce each other rather than fight (Elite Fantasy Basketball, Hashtag Basketball, SportsEthos punt guides). */
const COMBOS: Category[][] = [
  ["FG%", "TO"],
  ["FT%", "3PM"],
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

export function playerValue(player: BoardPlayer, punt: ReadonlySet<Category>, categories: Category[]): number {
  return valueUnder(player.season, punt, categories);
}

/** Our draft order under a build: every player, best fit first. */
export function preferenceOrder(players: BoardPlayer[], build: Build, categories: Category[]): BoardPlayer[] {
  const punt = new Set(build.punt);
  return players
    .map((p) => ({ p, v: playerValue(p, punt, categories) }))
    .sort((a, b) => b.v - a.v)
    .map(({ p }) => p);
}

export type BuildFit = {
  build: Build;
  /** Chance of winning a week against the average rival if we draft this build and the room drafts to form. */
  fit: number;
  /** Available players whose value rises most under this build. */
  anchors: BoardPlayer[];
};

export function buildFit(build: Build, room: Room, order: BoardPlayer[], available: BoardPlayer[]): BuildFit {
  const punt = new Set(build.punt);
  const none = new Set<Category>();
  const anchors = available
    .map((p) => ({ p, lift: playerValue(p, punt, room.categories) - playerValue(p, none, room.categories) }))
    .filter(({ lift }) => lift > 0)
    .sort((a, b) => b.lift - a.lift)
    .slice(0, 4)
    .map(({ p }) => p);
  return { build, fit: outlook(room, playOut(room, order).seats).winRate, anchors };
}

/**
 * How hard to lean into the leading build, in win-rate units: builds within
 * about this much of the leader still share weight. Early rounds hedge, late
 * rounds commit.
 */
export function temperature(round: number): number {
  if (round <= 3) return 0.03;
  if (round <= 7) return 0.01;
  return 0.0025;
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
