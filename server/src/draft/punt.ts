/**
 * Punt builds: which categories to concede, and how each one fares against
 * this room. A build is a plan for our remaining picks; its fit is our
 * expected winning percentage once the draft is played out under it. Conceding a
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

/** Repair only the last picks. The early roster stays on value; a late pick can patch the worst hole. */
const LATE_REPAIR = 5;
/** Last picks of the draft, where a playoff-week schedule is allowed to break a tie. */
const LATE_ROUNDS = 3;
/** One extra game in the playoff weeks, against a typical 3.5, for a late pick. */
const PLAYOFF_GAME = 0.05;
const TYPICAL_PLAYOFF_GAMES = 3.5;

/**
 * Value of a pick for a build, plus two late corrections. The early picks stay
 * on value. Over the last few picks, the worst category the build is not
 * punting pulls the choice, so the team does not drift into a punt it never
 * chose, and a team that plays more in the playoff weeks wins a tie.
 */
export function rosterScore(
  player: BoardPlayer,
  roster: BoardPlayer[],
  punt: ReadonlySet<Category>,
  categories: Category[],
  rosterSize: number,
): number {
  let score = playerValue(player, punt, categories);
  if (roster.length >= Math.max(LATE_REPAIR, rosterSize - LATE_REPAIR)) {
    let worst: { cat: Category; mean: number } | null = null;
    for (const cat of categories) {
      if (punt.has(cat)) continue;
      const mean = roster.reduce((sum, p) => sum + p.scores[cat], 0) / roster.length;
      if (mean < 0 && (!worst || mean < worst.mean)) worst = { cat, mean };
    }
    if (worst) score += -worst.mean * player.scores[worst.cat];
  }
  if (roster.length >= rosterSize - LATE_ROUNDS && player.playoffGames != null) {
    score += PLAYOFF_GAME * (player.playoffGames - TYPICAL_PLAYOFF_GAMES);
  }
  return score;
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
  /** What the draft maximizes for this build: winning percentage, or playoff value in a bracket league. */
  fit: number;
  /** Chance this build wins the title. Null when the league has no bracket. */
  titleOdds: number | null;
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
  const seats = playOut(room, order, undefined, (player, roster) => rosterScore(player, roster, punt, room.categories, room.rosterSize)).seats;
  const result = outlook(room, seats);
  return { build, fit: result.objective, titleOdds: result.playoff?.titleOdds ?? null, anchors };
}

/**
 * How hard to lean into the leading build, in category-share units (0.01 is
 * about a tenth of a category a week): builds within about this much of the
 * leader still share weight. Early rounds hedge, late rounds commit.
 */
export function temperature(round: number): number {
  if (round <= 3) return 0.01;
  if (round <= 7) return 0.003;
  return 0.001;
}

/** Softmax over fit, with temperatures scaled by the league's `leverage`. */
export function buildWeights(fits: BuildFit[], round: number, leverage: number): Map<string, number> {
  const weights = new Map<string, number>();
  if (!fits.length) return weights;
  const t = temperature(round) * leverage;
  const max = Math.max(...fits.map((f) => f.fit));
  const exps = fits.map((f) => Math.exp((f.fit - max) / t));
  const total = exps.reduce((a, b) => a + b, 0);
  fits.forEach((f, i) => weights.set(f.build.id, exps[i]! / total));
  return weights;
}
