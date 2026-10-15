/**
 * One full snake draft. Our seat runs either the production draft brain or the
 * same market drafting as everyone else (the control). Other seats draft near
 * ADP with noise that widens by round, and fill open starting slots late.
 */
import type { Board, BoardPlayer } from "../draft/board.js";
import { picksForSlot, roundOf, slotOfPick } from "../draft/order.js";
import { openStartingSlots, recommend } from "../draft/recommend.js";
import { positionEligible } from "../lineup/solver.js";
import { LEAGUE, ROSTER_POSITIONS } from "./league.js";
import { mix, mulberry32, type Rng } from "./rng.js";

export type Drafter = "brain" | "market";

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

/** Take the player whose ADP plus noise comes first. Ties and unranked players fall back to market order. */
export function marketPick(available: BoardPlayer[], roster: BoardPlayer[], picksLeft: number, round: number, rng: Rng): BoardPlayer | undefined {
  const open = openStartingSlots(ROSTER_POSITIONS, roster);
  const tight = open.length > 0 && picksLeft - open.length <= SLOT_SLACK;
  const healthy = available.filter((p) => p.gp > 0);
  const fits = tight ? healthy.filter((p) => open.some((slot) => positionEligible(p.positions, slot))) : healthy;
  let best: BoardPlayer | undefined;
  let bestAt = Number.POSITIVE_INFINITY;
  for (const player of fits.length ? fits : healthy) {
    const at = player.adp == null ? Number.POSITIVE_INFINITY : player.adp + noise(round, rng);
    if (at < bestAt || !best) {
      best = player;
      bestAt = at;
    }
  }
  return best;
}

export function runDraft(opts: { board: Board; ourSlot: number; ourDrafter: Drafter; seed: number }): DraftResult {
  const { numTeams, rounds } = LEAGUE;
  const byKey = new Map(opts.board.players.map((p) => [p.playerKey, p]));
  const rngs = Array.from({ length: numTeams }, (_, i) => mulberry32(mix(opts.seed, i + 1)));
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
        currentPick: pick,
        round,
        remainingPicks,
        committedBuild: null,
        limit: 1,
      });
      choice = rec.candidates[0]?.player.playerKey;
      build = rec.field.buildId;
    } else {
      const available = opts.board.players.filter((p) => !taken.has(p.playerKey));
      const current = roster.map((key) => byKey.get(key)!);
      choice = marketPick(available, current, remainingPicks.length, round, rngs[slot - 1]!)?.playerKey;
    }
    if (!choice) throw new Error(`No player left for pick ${pick}`);
    taken.add(choice);
    roster.push(choice);
    picks.push({ pick, playerKey: choice });
  }
  return { rosters, build };
}
