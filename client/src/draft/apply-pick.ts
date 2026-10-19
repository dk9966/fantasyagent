import type { DraftPickRow, DraftState } from "../api";

/** Same snake order as server/src/draft/order.ts. Slots and picks are 1-based. */
function roundOf(pick: number, numTeams: number): number {
  return Math.ceil(pick / numTeams);
}

function pickNumber(round: number, slot: number, numTeams: number): number {
  const base = (round - 1) * numTeams;
  return round % 2 === 1 ? base + slot : base + (numTeams - slot + 1);
}

function slotOfPick(pick: number, numTeams: number): number {
  const round = roundOf(pick, numTeams);
  const index = ((pick - 1) % numTeams) + 1;
  return round % 2 === 1 ? index : numTeams - index + 1;
}

function nextPickForSlot(slot: number, numTeams: number, rounds: number, afterPick: number): number | null {
  for (let round = 1; round <= rounds; round += 1) {
    const pick = pickNumber(round, slot, numTeams);
    if (pick > afterPick) return pick;
  }
  return null;
}

/**
 * Move the board forward for a pick before the server answers.
 * Returns the same state when the player is already gone or the draft is over.
 */
export function applyLocalPick(state: DraftState, playerKey: string): DraftState {
  if (state.onTheClock === "done") return state;
  if (state.picks.some((p) => p.playerKey === playerKey)) return state;

  const candidate = state.recommendation.candidates.find((c) => c.player.playerKey === playerKey);
  const available = state.available.find((p) => p.playerKey === playerKey);
  if (!candidate && !available) return state;

  const numTeams = state.draft.numTeams;
  const pick = state.currentPick;
  const slot = state.clockSlot ?? slotOfPick(pick, numTeams);
  const ours = state.onTheClock === "us";
  const player = candidate?.player;
  const row: DraftPickRow = {
    pick,
    round: roundOf(pick, numTeams),
    teamKey: "",
    playerKey,
    source: "manual",
    name: player?.name ?? available?.name ?? playerKey,
    team: player?.team ?? available?.team ?? "",
    positions: player?.positions ?? available?.positions ?? [],
    isOurs: ours,
    slot,
  };

  const currentPick = pick + 1;
  const done = currentPick > state.totalPicks;
  const clockSlot = done ? null : slotOfPick(currentPick, numTeams);
  const onTheClock = done ? "done" : state.ourSlot != null && clockSlot === state.ourSlot ? "us" : "them";
  const ourNextPick = state.ourSlot ? nextPickForSlot(state.ourSlot, numTeams, state.draft.rosterSize, pick) : null;
  const round = Math.min(state.draft.rosterSize, roundOf(currentPick, numTeams));

  return {
    ...state,
    picks: [...state.picks, row],
    currentPick,
    round,
    onTheClock,
    clockSlot,
    ourNextPick,
    roster: ours && player ? [...state.roster, player] : state.roster,
    available: state.available.filter((p) => p.playerKey !== playerKey),
    recommendation: {
      ...state.recommendation,
      currentPick,
      round,
      ourNextPick,
      candidates: state.recommendation.candidates.filter((c) => c.player.playerKey !== playerKey),
    },
    commentary: ours ? null : state.commentary,
  };
}

/** League size and slot, before any picks exist. */
export function applyLocalSetup(
  state: DraftState,
  patch: { numTeams?: number; rosterSize?: number; draftPosition?: number | null },
): DraftState {
  if (state.picks.length) return state;
  const numTeams = patch.numTeams ?? state.draft.numTeams;
  const rosterSize = patch.rosterSize ?? state.draft.rosterSize;
  let draftPosition = "draftPosition" in patch ? (patch.draftPosition ?? null) : state.draft.draftPosition;
  if (draftPosition != null && draftPosition > numTeams) draftPosition = null;
  return {
    ...state,
    draft: { ...state.draft, numTeams, rosterSize, draftPosition },
    totalPicks: numTeams * rosterSize,
    ourSlot: draftPosition,
    ourNextPick: draftPosition ? nextPickForSlot(draftPosition, numTeams, rosterSize, 0) : null,
    onTheClock: draftPosition === 1 ? "us" : "them",
    clockSlot: 1,
    currentPick: 1,
    round: 1,
  };
}

/** Empty the board so setup can change again before the server answers. */
export function applyLocalReset(state: DraftState): DraftState {
  const cleared = applyLocalSetup(
    { ...state, picks: [], roster: [] },
    { draftPosition: state.draft.draftPosition },
  );
  return {
    ...cleared,
    available: [],
    commentary: null,
    review: null,
    recommendation: { ...cleared.recommendation, candidates: [] },
  };
}
