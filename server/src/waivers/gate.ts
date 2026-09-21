export type BreakoutCandidate = {
  playerKey: string;
  name: string;
  lastGame: {
    fantasyPoints: number;
    minutes: number;
    started: boolean;
  };
  recentFantasyPoints: number[];
  roleSupport: {
    teammateInjury: boolean;
    listedStarter: boolean;
    repeatedProduction: boolean;
  };
  ownership: "fa" | "waiver" | "unknown";
};

export type BreakoutDrop = {
  playerKey: string;
  name: string;
  locked: boolean;
  recentAverage: number;
  isRestNightOnly: boolean;
  undroppable: boolean;
};

export type BreakoutLeague = {
  addsRemaining: number | null;
  usesFaab: boolean;
  waiverType: string;
};

export type BreakoutDecision =
  | { action: "auto_fa"; reason: string }
  | { action: "auto_waiver"; reason: string }
  | { action: "inbox"; reason: string }
  | { action: "skip"; reason: string };

export const STARTABLE_NIGHT_BAR = 22;
export const DROP_MARGIN = 1.8;
const MIN_STARTER_MINUTES = 28;

function roleSupportCount(role: BreakoutCandidate["roleSupport"]): number {
  return Number(role.teammateInjury) + Number(role.listedStarter) + Number(role.repeatedProduction);
}

export function evaluateBreakout(opts: {
  candidate: BreakoutCandidate;
  drop: BreakoutDrop | null;
  league: BreakoutLeague;
  startableNightBar?: number;
  dropMargin?: number;
}): BreakoutDecision {
  const bar = opts.startableNightBar ?? STARTABLE_NIGHT_BAR;
  const margin = opts.dropMargin ?? DROP_MARGIN;
  const { candidate, drop, league } = opts;

  if (league.addsRemaining != null && league.addsRemaining <= 0) {
    return { action: "skip", reason: "No adds remaining this period" };
  }
  if (!drop) {
    return { action: "inbox", reason: "Breakout found, unlock someone to drop" };
  }
  if (drop.locked) {
    return { action: "inbox", reason: "Breakout found, unlock someone to drop" };
  }
  if (drop.undroppable) {
    return { action: "inbox", reason: "Best drop candidate is undroppable on Yahoo" };
  }
  if (drop.isRestNightOnly) {
    return { action: "inbox", reason: "Unlocked drop is only sitting on a rest night" };
  }

  const last = candidate.lastGame;
  const realRole = last.started || last.minutes >= MIN_STARTER_MINUTES;
  if (!realRole) {
    return { action: "inbox", reason: "Minutes were not starter-level" };
  }

  const dropAvg = drop.recentAverage;
  const beatsDrop = dropAvg <= 0 ? last.fantasyPoints >= bar : last.fantasyPoints >= dropAvg * margin;
  if (last.fantasyPoints < bar || !beatsDrop) {
    return { action: "inbox", reason: "Box score is not a clear upgrade" };
  }

  if (roleSupportCount(candidate.roleSupport) < 1) {
    return { action: "inbox", reason: "No second supporting fact beyond the box score" };
  }

  const reason = `${candidate.name} put up ${last.fantasyPoints.toFixed(1)} fpts in ${last.minutes.toFixed(0)} minutes versus ${drop.name}'s ${dropAvg.toFixed(1)} recent average.`;

  if (candidate.ownership === "fa") {
    return { action: "auto_fa", reason };
  }
  if (league.usesFaab) {
    return { action: "inbox", reason: "FAAB leagues never auto-bid" };
  }
  if ((league.waiverType || "R").toUpperCase().startsWith("R") && candidate.ownership === "waiver") {
    return { action: "auto_waiver", reason };
  }
  if (candidate.ownership === "unknown" && !league.usesFaab) {
    return { action: "auto_fa", reason };
  }
  return { action: "inbox", reason };
}

export function weakestUnlockedDrop(
  players: BreakoutDrop[],
): BreakoutDrop | null {
  const droppable = players.filter((p) => !p.locked && !p.undroppable);
  if (!droppable.length) return null;
  return [...droppable].sort((a, b) => a.recentAverage - b.recentAverage)[0] ?? null;
}
