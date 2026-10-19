/**
 * Draft prep board: Yahoo's projection for every player, corrected in two
 * steps and valued for our league.
 *
 * 1. News. Researched, bounded changes to games and minutes Yahoo has not priced in.
 * 2. Team budgets. Each team's corrected lines are reconciled with what the team
 *    can produce (`team.ts`), so an injury or a new starter moves his teammates too.
 *
 * Value is the draft brain's: per-category G-lite scores against the drafted pool,
 * a missed game scoring as an empty box line.
 */
import { CATEGORIES, EMPTY_LINE, scaleLine, type Category, type StatLine } from "../draft/categories.js";
import { poolSizeOf } from "../draft/board.js";
import { availabilityFactor, buildPool, categoryScores, seasonScores, type CategoryScores, type Pool } from "../draft/value.js";
import { PlayerIndex } from "../intel/match.js";
import { SEASON_GAMES } from "../projections/blend.js";
import type { EspnProjection } from "../projections/espn.js";
import type { PlayerNews } from "./news.js";
import { applyShift, BUDGET_STATS, reconcileTeams, type BudgetStat, type TeamLoad, type TeamRates, type TeamShift } from "./team.js";
import type { SeasonLine, YahooPlayer } from "./yahoo.js";

export type MinutesSource = "espn" | "last season" | "estimate";

export type PrepPlayer = {
  id: string;
  name: string;
  team: string;
  positions: string[];
  yahooStatus: string | null;
  injuryNote: string | null;
  adp: number | null;
  yahooRank: number;
  /** Position in the market order: Yahoo ADP where it exists, Yahoo's rank after. */
  marketRank: number;
  valueRank: number;
  /** Rank on Yahoo's projection alone, before news and team budgets. */
  yahooValueRank: number;
  value: number;
  yahooValue: number;
  minutesSource: MinutesSource;
  yahoo: SeasonLine;
  final: SeasonLine;
  lastSeason: SeasonLine | null;
  /** Per-game G-lite scores on the final line. */
  scores: CategoryScores;
  /** Per scheduled game, missed games counted as empty box lines. */
  season: CategoryScores;
  shift: TeamShift;
  news: PlayerNews | null;
  notes: string[];
};

export type PrepBoard = {
  generatedAt: string;
  league: { name: string; numTeams: number; rosterSize: number; draftPicks: number; poolSize: number; categories: Category[] };
  teams: TeamLoad[];
  players: PrepPlayer[];
};

export type PrepInput = {
  yahoo: YahooPlayer[];
  espn: EspnProjection[];
  teamStats: Record<string, TeamRates>;
  news: Map<string, PlayerNews>;
  league: { name: string; numTeams: number; rosterSize: number; categories: Category[] };
  now?: Date;
};

const STAT_LABEL: Record<BudgetStat, string> = {
  FGA: "shots (with threes and turnovers)",
  FTA: "free throws",
  REB: "rebounds",
  AST: "assists",
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const signedPct = (x: number) => `${x > 0 ? "+" : ""}${pct(x)}`;
const production = (l: StatLine) => l.PTS + l.REB + l.AST;

/**
 * Yahoo does not project minutes. ESPN's projection is used where it has one,
 * then last season's; otherwise minutes are inferred from production at the
 * median minutes-per-production of players whose minutes are known.
 */
function withMinutes(yahoo: YahooPlayer[], espn: EspnProjection[]): Map<string, { perGame: StatLine; source: MinutesSource }> {
  const index = new PlayerIndex(espn.map((e) => ({ key: e.espnId, name: e.name, team: e.team, row: e })));
  const known = new Map<string, { minutes: number; source: MinutesSource }>();
  for (const p of yahoo) {
    const espnMinutes = index.find(p.name, p.team)?.row.projection?.perGame.MIN ?? 0;
    const lastMinutes = p.lastSeason?.perGame.MIN ?? 0;
    if (espnMinutes > 0) known.set(p.yahooId, { minutes: espnMinutes, source: "espn" });
    else if (lastMinutes > 0) known.set(p.yahooId, { minutes: lastMinutes, source: "last season" });
  }
  const minutesPerProduction = median(
    yahoo.filter((p) => p.projection && known.get(p.yahooId)?.source === "espn" && production(p.projection.perGame) > 0)
      .map((p) => known.get(p.yahooId)!.minutes / production(p.projection!.perGame)),
  );
  const out = new Map<string, { perGame: StatLine; source: MinutesSource }>();
  for (const p of yahoo) {
    if (!p.projection) continue;
    const hit = known.get(p.yahooId);
    const minutes = hit?.minutes ?? production(p.projection.perGame) * minutesPerProduction;
    out.set(p.yahooId, { perGame: { ...p.projection.perGame, MIN: minutes }, source: hit?.source ?? "estimate" });
  }
  return out;
}

/** Share of a researched adjustment that is applied, by the researcher's confidence in it. */
const CONFIDENCE_WEIGHT: Record<PlayerNews["adjustment"]["confidence"], number> = { high: 1, medium: 0.75, low: 0.5 };

/** The adjustment as applied: weighted by confidence, games rounded. */
function appliedNews(news: PlayerNews | undefined): { games: number; minutesShift: number } {
  if (!news) return { games: 0, minutesShift: 0 };
  const weight = CONFIDENCE_WEIGHT[news.adjustment.confidence];
  return { games: Math.round(news.adjustment.games * weight), minutesShift: news.adjustment.minutesShift * weight };
}

function withNews(line: SeasonLine, news: PlayerNews | undefined): SeasonLine {
  const { games, minutesShift } = appliedNews(news);
  return {
    perGame: minutesShift ? scaleLine(line.perGame, 1 + minutesShift) : line.perGame,
    gp: Math.max(0, Math.min(SEASON_GAMES, line.gp + games)),
  };
}

function seasonValue(line: SeasonLine, pool: Pool, absent: CategoryScores) {
  const scores = categoryScores(line.perGame, pool);
  const season = seasonScores(scores, availabilityFactor(line.gp), absent);
  const value = pool.categories.reduce((sum, c) => sum + season[c], 0);
  return { scores, season, value };
}

function rankOf<T>(items: T[], score: (item: T) => number): Map<T, number> {
  return new Map([...items].sort((a, b) => score(b) - score(a)).map((item, i) => [item, i + 1]));
}

type Absence = { id: string; label: string };

/** Fewer missed games than this are not worth naming as a reason teammates gain. */
const NOTABLE_ABSENCE = 5;

/** Each team's players the news takes notable games from, most minutes lost first. */
function absencesByTeam(players: YahooPlayer[], base: Map<string, SeasonLine>, news: Map<string, PlayerNews>): Map<string, Absence[]> {
  const lost = players
    .map((p) => ({ p, games: appliedNews(news.get(p.yahooId)).games }))
    .filter(({ games }) => games <= -NOTABLE_ABSENCE)
    .sort((a, b) => a.games * base.get(a.p.yahooId)!.perGame.MIN - b.games * base.get(b.p.yahooId)!.perGame.MIN);
  const out = new Map<string, Absence[]>();
  for (const { p, games } of lost) out.set(p.team, [...(out.get(p.team) ?? []), { id: p.yahooId, label: `${p.name} (${games} games)` }]);
  return out;
}

function teamNotes(player: { id: string; team: string; yahoo: SeasonLine }, shift: TeamShift, load: TeamLoad | undefined, absences: Absence[]): string[] {
  if (!load) return [];
  const notes: string[] = [];
  const minutes = `As a ${player.yahoo.perGame.MIN.toFixed(0)}-minute player he`;
  if (shift.minutesFactor < 0.99) {
    notes.push(
      `${player.team}'s projections add up to ${pct(load.minutesLoad)} of a typical team's minutes. ` +
        `${minutes} gives back ${pct(1 - shift.minutesFactor)} of his minutes to that crowding.`,
    );
  } else if (shift.minutesFactor > 1.01) {
    const teammates = absences.filter((a) => a.id !== player.id).slice(0, 3).map((a) => a.label);
    const missing = teammates.length ? `, with ${teammates.join(", ")} out per the news` : "";
    notes.push(
      `${player.team}'s projections add up to only ${pct(load.minutesLoad)} of a typical team's minutes${missing}. ` +
        `${minutes} picks up ${pct(shift.minutesFactor - 1)} more minutes.`,
    );
  }
  const moved = BUDGET_STATS.filter((s) => Math.abs(shift.usageFactor[s] - 1) >= 0.01);
  if (moved.length) {
    const parts = moved.map((s) => `${STAT_LABEL[s]} ${signedPct(shift.usageFactor[s] - 1)}`);
    notes.push(`Measured against what ${player.team} should produce, everyone's share moves: ${parts.join(", ")}.`);
  }
  return notes;
}

function newsNotes(news: PlayerNews | undefined): string[] {
  const { games, minutesShift } = appliedNews(news);
  if (!news || (!games && !minutesShift)) return [];
  const parts = [
    games ? `${games > 0 ? "+" : ""}${games} games` : null,
    minutesShift ? `${minutesShift > 0 ? "+" : ""}${pct(minutesShift)} per-game production` : null,
  ].filter(Boolean);
  const weight = news.adjustment.confidence === "high" ? "" : `, ${pct(CONFIDENCE_WEIGHT[news.adjustment.confidence])} weight`;
  return [`News (${news.adjustment.confidence} confidence${weight}): ${parts.join(", ")}. ${news.adjustmentReason}`];
}

function marketNote(valueRank: number, marketRank: number): string[] {
  const gap = marketRank - valueRank;
  if (Math.abs(gap) < 25) return [];
  return gap > 0
    ? [`Value rank ${valueRank} against a market slot of ${marketRank}: available later than his line says he is worth. Check the news before trusting the gap; the market often knows about health first.`]
    : [`Value rank ${valueRank} against a market slot of ${marketRank}: the room will take him earlier than his line justifies.`];
}

export function buildPrepBoard(input: PrepInput): PrepBoard {
  const draftPicks = input.league.numTeams * input.league.rosterSize;
  const poolSize = poolSizeOf(input.league.numTeams, input.league.rosterSize);

  const projected = withMinutes(input.yahoo, input.espn);
  const players = input.yahoo.filter((p) => projected.has(p.yahooId));
  const base = new Map(players.map((p) => [p.yahooId, { perGame: projected.get(p.yahooId)!.perGame, gp: p.projection!.gp }]));
  const adjusted = new Map(players.map((p) => [p.yahooId, withNews(base.get(p.yahooId)!, input.news.get(p.yahooId))]));

  const { players: shifts, teams } = reconcileTeams(
    players.map((p) => ({ id: p.yahooId, team: p.team, ...adjusted.get(p.yahooId)! })),
    input.teamStats,
  );
  const final = new Map(
    players.map((p) => {
      const line = adjusted.get(p.yahooId)!;
      return [p.yahooId, { perGame: applyShift(line.perGame, shifts.get(p.yahooId)!), gp: line.gp }];
    }),
  );
  const absences = absencesByTeam(players, base, input.news);

  const marketScore = (p: YahooPlayer) => -(p.adp ?? p.rank);
  const marketRank = rankOf(input.yahoo, marketScore);
  const poolLines = [...players]
    .sort((a, b) => marketRank.get(a)! - marketRank.get(b)!)
    .map((p) => final.get(p.yahooId)!)
    .filter((l) => l.gp > 0)
    .slice(0, poolSize)
    .map((l) => l.perGame);
  const pool = buildPool(poolLines, input.league.categories);
  const absent = categoryScores(EMPTY_LINE, pool);

  const valued = players.map((p) => ({
    p,
    final: seasonValue(final.get(p.yahooId)!, pool, absent),
    yahoo: seasonValue(base.get(p.yahooId)!, pool, absent),
  }));
  const valueRank = rankOf(valued, (v) => v.final.value);
  const yahooValueRank = rankOf(valued, (v) => v.yahoo.value);
  const loads = new Map(teams.map((t) => [t.team, t]));

  const board = valued
    .filter((v) => valueRank.get(v)! <= poolSize || marketRank.get(v.p)! <= poolSize)
    .map((v): PrepPlayer => {
      const { p } = v;
      const shift = shifts.get(p.yahooId)!;
      const news = input.news.get(p.yahooId);
      const line = { id: p.yahooId, team: p.team, yahoo: base.get(p.yahooId)!, final: final.get(p.yahooId)! };
      return {
        id: p.yahooId,
        name: p.name,
        team: p.team,
        positions: p.positions,
        yahooStatus: p.status,
        injuryNote: p.injuryNote,
        adp: p.adp,
        yahooRank: p.rank,
        marketRank: marketRank.get(p)!,
        valueRank: valueRank.get(v)!,
        yahooValueRank: yahooValueRank.get(v)!,
        value: v.final.value,
        yahooValue: v.yahoo.value,
        minutesSource: projected.get(p.yahooId)!.source,
        yahoo: line.yahoo,
        final: line.final,
        lastSeason: p.lastSeason,
        scores: v.final.scores,
        season: v.final.season,
        shift,
        news: news ?? null,
        notes: [
          ...newsNotes(news),
          ...teamNotes(line, shift, loads.get(p.team), absences.get(p.team) ?? []),
          ...marketNote(valueRank.get(v)!, marketRank.get(p)!),
        ],
      };
    })
    .sort((a, b) => a.valueRank - b.valueRank);

  return {
    generatedAt: (input.now ?? new Date()).toISOString(),
    league: { ...input.league, draftPicks, poolSize, categories: input.league.categories.length ? input.league.categories : [...CATEGORIES] },
    teams,
    players: board,
  };
}
