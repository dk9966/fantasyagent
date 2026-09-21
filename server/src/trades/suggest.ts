import type { LineupPlayer } from "../lineup/solver.js";

export type TradePiece = { playerKey: string; name: string; recentPoints: number; positions: string[] };

export type TradeIdea = {
  counterpartyTeamKey: string;
  counterpartyName: string;
  send: TradePiece[];
  receive: TradePiece[];
  score: number;
  rationale: string;
};

const START_POS = new Set(["PG", "SG", "G", "SF", "PF", "F", "C", "Util", "UTIL"]);

function primaryNeed(positions: string[]): string {
  return positions.find((p) => START_POS.has(p) && p !== "Util" && p !== "UTIL") || positions[0] || "Util";
}

export function suggestTrades(opts: {
  ourTeamKey: string;
  ourPlayers: Array<LineupPlayer & { locked: boolean }>;
  others: Array<{
    teamKey: string;
    name: string;
    players: LineupPlayer[];
  }>;
}): TradeIdea[] {
  const ours = opts.ourPlayers.filter((p) => !p.locked);
  if (!ours.length) return [];

  const ourByNeed = new Map<string, number>();
  for (const player of opts.ourPlayers) {
    const need = primaryNeed(player.eligiblePositions);
    ourByNeed.set(need, Math.max(ourByNeed.get(need) ?? 0, player.recentPoints));
  }

  const weakNeeds = [...ourByNeed.entries()]
    .sort((a, b) => a[1] - b[1])
    .slice(0, 3)
    .map(([pos]) => pos);

  const sendCandidates = [...ours].sort((a, b) => a.recentPoints - b.recentPoints).slice(0, 4);
  const ideas: TradeIdea[] = [];

  for (const other of opts.others) {
    if (other.teamKey === opts.ourTeamKey) continue;
    const theirSurplus = [...other.players].sort((a, b) => b.recentPoints - a.recentPoints);
    for (const target of theirSurplus) {
      const need = primaryNeed(target.eligiblePositions);
      if (weakNeeds.length && !weakNeeds.includes(need) && !target.eligiblePositions.some((p) => weakNeeds.includes(p))) {
        continue;
      }
      const send = sendCandidates.find(
        (p) => p.playerKey !== target.playerKey && p.recentPoints < target.recentPoints - 2,
      );
      if (!send) continue;
      const score = target.recentPoints - send.recentPoints;
      if (score < 3) continue;
      ideas.push({
        counterpartyTeamKey: other.teamKey,
        counterpartyName: other.name,
        send: [
          {
            playerKey: send.playerKey,
            name: send.name,
            recentPoints: send.recentPoints,
            positions: send.eligiblePositions,
          },
        ],
        receive: [
          {
            playerKey: target.playerKey,
            name: target.name,
            recentPoints: target.recentPoints,
            positions: target.eligiblePositions,
          },
        ],
        score,
        rationale: `You are thin at ${need}. Offer ${send.name} (${send.recentPoints.toFixed(1)} recent) to ${other.name} for ${target.name} (${target.recentPoints.toFixed(1)} recent).`,
      });
    }
  }

  ideas.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const unique: TradeIdea[] = [];
  for (const idea of ideas) {
    const key = `${idea.counterpartyTeamKey}:${idea.receive[0]?.playerKey}:${idea.send[0]?.playerKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(idea);
    if (unique.length >= 5) break;
  }
  return unique;
}
