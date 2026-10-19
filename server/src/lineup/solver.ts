import type { RosterPlayer } from "../yahoo/types.js";

export const BENCH_SLOTS = new Set(["BN", "IL", "IL+", "IR", "IR+", "NA"]);
export const INJURY_SLOTS = new Set(["IL", "IL+", "IR", "IR+"]);

/** Players a team drafts: every roster slot except injury slots. */
export function rosterSizeOf(rosterPositions: { position: string; count: number }[]): number {
  return rosterPositions.filter((p) => !INJURY_SLOTS.has(p.position)).reduce((sum, p) => sum + p.count, 0);
}
const OUT_STATUSES = new Set(["O", "OUT", "INJ", "NA", "SUSP", "IL", "IR"]);

export type LineupPlayer = RosterPlayer & {
  hasGame: boolean;
  recentPoints: number;
};

export type LineupMove = {
  playerKey: string;
  name: string;
  from: string;
  to: string;
  reason: string;
};

export type LineupPlan = {
  date: string;
  assignments: { playerKey: string; name: string; position: string }[];
  started: LineupMove[];
  benched: LineupMove[];
  unchanged: number;
};

function isOut(status: string | null): boolean {
  if (!status) return false;
  return OUT_STATUSES.has(status.toUpperCase());
}

function isGtd(status: string | null): boolean {
  if (!status) return false;
  const s = status.toUpperCase();
  return s === "GTD" || s === "DTD" || s === "P";
}

function canStart(player: LineupPlayer, allowGtd: boolean): boolean {
  if (!player.hasGame) return false;
  if (isOut(player.status)) return false;
  if (isGtd(player.status) && !allowGtd) return false;
  return true;
}

export function positionEligible(positions: string[], slot: string): boolean {
  if (slot === "Util" || slot === "UTIL") return true;
  if (positions.includes(slot)) return true;
  if (slot === "G") {
    return positions.some((p) => p === "PG" || p === "SG" || p === "G");
  }
  if (slot === "F") {
    return positions.some((p) => p === "SF" || p === "PF" || p === "F");
  }
  return false;
}

function eligibleFor(player: LineupPlayer, slot: string): boolean {
  return positionEligible(player.eligiblePositions, slot);
}

function expandSlots(rosterPositions: { position: string; count: number }[]): {
  starting: string[];
  bench: string[];
  injury: string[];
} {
  const starting: string[] = [];
  const bench: string[] = [];
  const injury: string[] = [];
  for (const slot of rosterPositions) {
    for (let i = 0; i < slot.count; i += 1) {
      if (INJURY_SLOTS.has(slot.position)) injury.push(slot.position);
      else if (BENCH_SLOTS.has(slot.position)) bench.push(slot.position);
      else starting.push(slot.position);
    }
  }
  return { starting, bench, injury };
}

function specificity(
  slot: string,
  players: LineupPlayer[],
): number {
  return players.filter((p) => eligibleFor(p, slot)).length;
}

export function solveLineup(opts: {
  date: string;
  rosterPositions: { position: string; count: number }[];
  players: LineupPlayer[];
}): LineupPlan {
  const slots = expandSlots(opts.rosterPositions);
  const remaining = [...opts.players];
  const assignments = new Map<string, { player: LineupPlayer; position: string; reason: string }>();

  const assign = (player: LineupPlayer, position: string, reason: string) => {
    assignments.set(player.playerKey, { player, position, reason });
    const idx = remaining.findIndex((p) => p.playerKey === player.playerKey);
    if (idx >= 0) remaining.splice(idx, 1);
  };

  const pickForSlot = (slot: string, allowGtd: boolean): LineupPlayer | null => {
    const candidates = remaining
      .filter((p) => eligibleFor(p, slot) && canStart(p, allowGtd))
      .sort((a, b) => b.recentPoints - a.recentPoints);
    return candidates[0] ?? null;
  };

  const orderedSlots = [...slots.starting].sort(
    (a, b) => specificity(a, remaining) - specificity(b, remaining),
  );

  for (const slot of orderedSlots) {
    const healthy = pickForSlot(slot, false);
    if (healthy) {
      assign(healthy, slot, `Best healthy option for ${slot} with a game`);
      continue;
    }
    const gtd = pickForSlot(slot, true);
    if (gtd) {
      assign(gtd, slot, `No healthier option for ${slot}; starting GTD`);
    }
  }

  for (const player of [...remaining]) {
    if (isOut(player.status) && slots.injury.length) {
      const slot = slots.injury.shift();
      if (slot) assign(player, slot, "Out; parked on IL");
    }
  }

  for (const player of [...remaining]) {
    const slot = slots.bench.shift() || "BN";
    const reason = !player.hasGame
      ? "No game"
      : isOut(player.status)
        ? "Out"
        : "Behind healthier options";
    assign(player, slot, reason);
  }

  const started: LineupMove[] = [];
  const benched: LineupMove[] = [];
  let unchanged = 0;
  const assignmentList: LineupPlan["assignments"] = [];

  for (const player of opts.players) {
    const next = assignments.get(player.playerKey);
    const to = next?.position || player.selectedPosition || "BN";
    assignmentList.push({ playerKey: player.playerKey, name: player.name, position: to });
    if (to === player.selectedPosition) {
      unchanged += 1;
      continue;
    }
    const move: LineupMove = {
      playerKey: player.playerKey,
      name: player.name,
      from: player.selectedPosition,
      to,
      reason: next?.reason || "Adjusted",
    };
    if (!BENCH_SLOTS.has(to) && BENCH_SLOTS.has(player.selectedPosition)) started.push(move);
    else if (BENCH_SLOTS.has(to) && !BENCH_SLOTS.has(player.selectedPosition)) benched.push(move);
    else if (!BENCH_SLOTS.has(to)) started.push(move);
    else benched.push(move);
  }

  return {
    date: opts.date,
    assignments: assignmentList,
    started,
    benched,
    unchanged,
  };
}

export function movesToApply(
  plan: LineupPlan,
  players: LineupPlayer[],
): { playerKey: string; position: string }[] {
  const byKey = new Map(players.map((p) => [p.playerKey, p]));
  return plan.assignments.filter((assignment) => {
    const current = byKey.get(assignment.playerKey);
    if (!current) return false;
    if (current.selectedPosition === assignment.position) return false;
    if (!current.isEditable) return false;
    return true;
  }).map((assignment) => ({
    playerKey: assignment.playerKey,
    position: assignment.position,
  }));
}
