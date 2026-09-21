/** Snake draft arithmetic. Slots and picks are 1-based. */

export function roundOf(pick: number, numTeams: number): number {
  return Math.ceil(pick / numTeams);
}

export function pickNumber(round: number, slot: number, numTeams: number): number {
  const base = (round - 1) * numTeams;
  return round % 2 === 1 ? base + slot : base + (numTeams - slot + 1);
}

export function slotOfPick(pick: number, numTeams: number): number {
  const round = roundOf(pick, numTeams);
  const index = ((pick - 1) % numTeams) + 1;
  return round % 2 === 1 ? index : numTeams - index + 1;
}

export function picksForSlot(slot: number, numTeams: number, rounds: number): number[] {
  const out: number[] = [];
  for (let round = 1; round <= rounds; round += 1) out.push(pickNumber(round, slot, numTeams));
  return out;
}

/** Our first pick strictly after `afterPick` (0 means "before the draft starts"). */
export function nextPickForSlot(slot: number, numTeams: number, rounds: number, afterPick: number): number | null {
  return picksForSlot(slot, numTeams, rounds).find((p) => p > afterPick) ?? null;
}

/**
 * Team key by slot, learned from the picks made so far. Round one settles the
 * order; later rounds only confirm it. Returns null until a full round exists.
 */
export function orderFromPicks(picks: Array<{ pick: number; teamKey: string }>, numTeams: number): string[] | null {
  const order: string[] = new Array(numTeams).fill("");
  for (const { pick, teamKey } of picks) {
    if (pick < 1) continue;
    const slot = slotOfPick(pick, numTeams);
    if (!order[slot - 1]) order[slot - 1] = teamKey;
  }
  return order.every(Boolean) ? order : null;
}

/** Infer our slot from the picks we have already made, else null. */
export function slotFromPicks(picks: Array<{ pick: number; teamKey: string }>, teamKey: string, numTeams: number): number | null {
  const mine = picks.find((p) => p.teamKey === teamKey);
  return mine ? slotOfPick(mine.pick, numTeams) : null;
}
