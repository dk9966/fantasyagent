/** Post-draft grading: how each team's roster stacks up per category, our odds against it, and how often we followed the board. */
import type { BoardPlayer } from "./board.js";
import type { Category } from "./categories.js";
import type { StoredRecommendation } from "./commentary.js";
import { matchup, teamTotals, type Scoring } from "./matchup.js";
import type { CategoryScores } from "./value.js";

export type TeamProfile = {
  teamKey: string;
  name: string;
  isOurs: boolean;
  scores: CategoryScores;
  total: number;
  /** Categories where this team ranks in the top third of the league. */
  strong: Category[];
  /** Our expected share of a week against this team; null for our own row. */
  winPct: number | null;
};

export type DraftReview = {
  teams: TeamProfile[];
  ourRankByCategory: Record<Category, number>;
  picks: Array<{ pick: number; round: number; took: string; recommended: string | null; followed: boolean }>;
  followedRate: number | null;
};

export function reviewDraft(opts: {
  picks: Array<{ pick: number; round: number; teamKey: string; playerKey: string }>;
  players: Map<string, BoardPlayer>;
  ourTeamKey: string;
  teamNames: Map<string, string>;
  categories: Category[];
  rosterSize: number;
  scoring: Scoring;
  recommendations: Map<number, StoredRecommendation["candidates"]>;
}): DraftReview {
  const byTeam = new Map<string, BoardPlayer[]>();
  for (const p of opts.picks) {
    const player = opts.players.get(p.playerKey);
    if (!player) continue;
    const list = byTeam.get(p.teamKey) ?? [];
    list.push(player);
    byTeam.set(p.teamKey, list);
  }

  const ourScores = teamTotals(byTeam.get(opts.ourTeamKey) ?? []);
  const teams: TeamProfile[] = [...byTeam.entries()].map(([teamKey, roster]) => {
    const scores = teamTotals(roster);
    const isOurs = teamKey === opts.ourTeamKey;
    return {
      teamKey,
      name: opts.teamNames.get(teamKey) ?? teamKey,
      isOurs,
      scores,
      total: opts.categories.reduce((sum, c) => sum + scores[c], 0),
      strong: [],
      winPct: isOurs ? null : matchup(ourScores, scores, opts).winPct,
    };
  });

  const ourRankByCategory = {} as Record<Category, number>;
  const topThird = Math.max(1, Math.ceil(teams.length / 3));
  for (const cat of opts.categories) {
    const ranked = [...teams].sort((a, b) => b.scores[cat] - a.scores[cat]);
    ranked.slice(0, topThird).forEach((t) => t.strong.push(cat));
    ourRankByCategory[cat] = ranked.findIndex((t) => t.isOurs) + 1;
  }
  teams.sort((a, b) => b.total - a.total);

  const ours = opts.picks.filter((p) => p.teamKey === opts.ourTeamKey);
  const picks = ours.map((p) => {
    const recommended = opts.recommendations.get(p.pick)?.[0] ?? null;
    return {
      pick: p.pick,
      round: p.round,
      took: opts.players.get(p.playerKey)?.name ?? p.playerKey,
      recommended: recommended?.name ?? null,
      followed: recommended?.playerKey === p.playerKey,
    };
  });
  const graded = picks.filter((p) => p.recommended);
  return {
    teams,
    ourRankByCategory,
    picks,
    followedRate: graded.length ? graded.filter((p) => p.followed).length / graded.length : null,
  };
}
