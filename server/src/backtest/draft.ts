/**
 * One full snake draft. Our seat runs either the production draft brain or the
 * same market drafting as everyone else (the control). Other seats draft near
 * ADP with noise that widens by round, and fill open starting slots late. In
 * the punting room most of them also lean toward a punt once the early rounds
 * are done.
 */
import type { Board, BoardPlayer } from "../draft/board.js";
import type { Category } from "../draft/categories.js";
import { picksForSlot, roundOf, slotOfPick } from "../draft/order.js";
import { openStartingSlots, recommend } from "../draft/recommend.js";
import { valueUnder } from "../draft/value.js";
import { positionEligible } from "../lineup/solver.js";
import { PLAYOFFS } from "../league.js";
import { LEAGUE, ROSTER_POSITIONS } from "./league.js";
import { mix, mulberry32, type Rng } from "./rng.js";

export type Drafter = "brain" | "market";
/** "adp": every rival drafts the market. "punt": rivals draw a build and lean into it. */
export type RoomKind = "adp" | "punt";

/**
 * Builds rivals draw in the punting room, weighted by how common Elite Fantasy
 * Basketball says each is: punt FG% first, then FT% and assists, and about a
 * third of managers drafting straight off the board.
 */
const RIVAL_BUILDS: Array<{ punt: Category[]; weight: number }> = [
  { punt: [], weight: 0.35 },
  { punt: ["FG%"], weight: 0.12 },
  { punt: ["FG%", "TO"], weight: 0.08 },
  { punt: ["FT%"], weight: 0.12 },
  { punt: ["AST"], weight: 0.12 },
  { punt: ["3PM"], weight: 0.07 },
  { punt: ["BLK"], weight: 0.05 },
  { punt: ["STL"], weight: 0.05 },
  { punt: ["PTS"], weight: 0.04 },
];
/** Rivals draft off the board for the first rounds and lean from this one on. */
const LEAN_FROM_ROUND = 3;
/** A leaning rival takes the best fit for its build among this many players at the top of its board. */
const LEAN_WINDOW = 5;

export type Lean = { punt: ReadonlySet<Category>; categories: Category[] };

function drawBuild(rng: Rng): Category[] {
  let u = rng() * RIVAL_BUILDS.reduce((sum, b) => sum + b.weight, 0);
  for (const build of RIVAL_BUILDS) {
    u -= build.weight;
    if (u < 0) return build.punt;
  }
  return [];
}

export type DraftResult = {
  /** Player keys by draft slot (index 0 is slot 1), in pick order. */
  rosters: string[][];
  /** The build the brain leaned on at its last pick; null for the control. */
  build: string | null;
};

/** When picks left minus open starting slots is this small, a market drafter only takes players who fill one. */
const SLOT_SLACK = 2;

/** Logistic noise around ADP, on the same scale `survivalAt` assumes, so the brain's survival odds describe this room. */
function noise(round: number, rng: Rng): number {
  const u = Math.min(1 - 1e-12, Math.max(1e-12, rng()));
  return (3 + 0.7 * round) * Math.log(u / (1 - u));
}

/**
 * Take the player whose ADP plus noise comes first, or with a lean from round
 * LEAN_FROM_ROUND on, the best fit among the first LEAN_WINDOW of them.
 * Ties and unranked players fall back to market order.
 */
export function marketPick(
  available: BoardPlayer[],
  roster: BoardPlayer[],
  picksLeft: number,
  round: number,
  rng: Rng,
  lean?: Lean,
): BoardPlayer | undefined {
  const open = openStartingSlots(ROSTER_POSITIONS, roster);
  const tight = open.length > 0 && picksLeft - open.length <= SLOT_SLACK;
  const healthy = available.filter((p) => p.gp > 0);
  const fits = tight ? healthy.filter((p) => open.some((slot) => positionEligible(p.positions, slot))) : healthy;
  const board = (fits.length ? fits : healthy)
    .map((player) => ({ player, at: player.adp == null ? Number.POSITIVE_INFINITY : player.adp + noise(round, rng) }))
    .sort((a, b) => a.at - b.at)
    .map(({ player }) => player);
  if (!lean?.punt.size || round < LEAN_FROM_ROUND) return board[0];
  const fit = (p: BoardPlayer) => valueUnder(p.season, lean.punt, lean.categories);
  return board.slice(0, LEAN_WINDOW).reduce<BoardPlayer | undefined>((best, p) => (!best || fit(p) > fit(best) ? p : best), undefined);
}

export function runDraft(opts: { board: Board; ourSlot: number; ourDrafter: Drafter; seed: number; room?: RoomKind }): DraftResult {
  const { numTeams, rounds } = LEAGUE;
  const byKey = new Map(opts.board.players.map((p) => [p.playerKey, p]));
  const rngs = Array.from({ length: numTeams }, (_, i) => mulberry32(mix(opts.seed, i + 1)));
  const leans: Array<Lean | undefined> = Array.from({ length: numTeams }, (_, i) =>
    opts.room === "punt" && i + 1 !== opts.ourSlot
      ? { punt: new Set(drawBuild(mulberry32(mix(opts.seed, i + 1, 1)))), categories: opts.board.categories }
      : undefined,
  );
  const rosters: string[][] = Array.from({ length: numTeams }, () => []);
  const picks: Array<{ pick: number; playerKey: string }> = [];
  const taken = new Set<string>();
  let build: string | null = null;

  for (let pick = 1; pick <= numTeams * rounds; pick += 1) {
    const slot = slotOfPick(pick, numTeams);
    const round = roundOf(pick, numTeams);
    const roster = rosters[slot - 1]!;
    const remainingPicks = picksForSlot(slot, numTeams, rounds).filter((p) => p >= pick);

    let choice: string | undefined;
    if (slot === opts.ourSlot && opts.ourDrafter === "brain") {
      const rec = recommend({
        board: opts.board,
        picks,
        ourPlayerKeys: new Set(roster),
        rosterPositions: ROSTER_POSITIONS,
        numTeams,
        rosterSize: rounds,
        scoring: "categories",
        playoff: PLAYOFFS,
        currentPick: pick,
        round,
        remainingPicks,
        limit: 1,
      });
      choice = rec.candidates[0]?.player.playerKey;
      build = rec.field.buildId;
    } else {
      const available = opts.board.players.filter((p) => !taken.has(p.playerKey));
      const current = roster.map((key) => byKey.get(key)!);
      choice = marketPick(available, current, remainingPicks.length, round, rngs[slot - 1]!, leans[slot - 1])?.playerKey;
    }
    if (!choice) throw new Error(`No player left for pick ${pick}`);
    taken.add(choice);
    roster.push(choice);
    picks.push({ pick, playerKey: choice });
  }
  return { rosters, build };
}
