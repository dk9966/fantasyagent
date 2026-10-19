import { datesBetween, weekEndSunday, weeksBetween } from "../dates.js";
import type { LineupPlayer } from "../lineup/solver.js";
import { BENCH_SLOTS } from "../lineup/solver.js";
import {
  athleteIndex,
  gameLog,
  leagueInjuries,
  matchAthlete,
  playerNews,
  positionsOverlap,
  toYahooStats,
  type EspnAthlete,
  type InjuryReport,
  type NewsItem,
} from "../nba/espn.js";
import { nbaTeamsPlayingOn, normalizeAbbr } from "../nba/schedule.js";
import type { LeagueSettings, PlayerStats, RosterPlayer } from "../yahoo/types.js";
import { decideBudget, type BudgetDecision } from "./budget.js";
import {
  categoryGain,
  categoryPool,
  categoryWeights,
  categoryZ,
  fantasyPointsFor,
  pointsGain,
  projectPerGame,
  usableGames,
  type CategoryPool,
  type DaySlot,
} from "./value.js";

const OUT_STATUSES = new Set(["O", "OUT", "INJ", "IL", "IR", "SUSP", "NA"]);
const INJURED_STATUSES = /out|doubtful|injured/i;
const NON_SCORING = new Set(["GP", "GS", "MIN", "MPG"]);

export type StatWindows = { season?: PlayerStats; lastMonth?: PlayerStats; lastWeek?: PlayerStats };

export type PerGame = {
  gp: number;
  minutes: number | null;
  stats: Record<string, number>;
  points: number | null;
};

export type TeammateOut = {
  name: string;
  position: string;
  status: string;
  returnDate: string | null;
  comment: string;
  seasonMinutes: number | null;
  seasonValue: number | null;
};

export type PlayerDossier = {
  playerKey: string;
  name: string;
  team: string;
  positions: string[];
  status: string | null;
  statusFull: string | null;
  percentOwned: number | null;
  hasRecentNotes: boolean;
  projection: {
    perGame: number;
    last5Avg: number | null;
    lastMonthAvg: number | null;
    seasonAvg: number | null;
    recentMinutes: number | null;
    seasonMinutes: number | null;
    minutesTrend: number | null;
    roleChange: boolean;
  };
  recentGames: Array<{ date: string; opponent: string; minutes: number; value: number | null }>;
  news: NewsItem[];
  teammatesOut: TeammateOut[];
  gamesThisWeek: string[];
  usableGames: number;
};

/** What a live game showed and what X said about it, for a player the live watcher pointed at. */
export type LiveNote = {
  event: string;
  finding: string;
  cause: string;
  lasting: boolean;
  confidence: number;
  sources: string[];
  /** Who in the league owns the players involved. Null for finds that did not come from a league board. */
  context: string | null;
};

export type PairDossier = {
  league: {
    scoringType: string;
    isPointsLeague: boolean;
    categories: string[];
    weekEnd: string;
    daysLeftInWeek: number;
    weeksLeft: number;
    addsRemaining: number | null;
    maxWeeklyAdds: number | null;
    usesFaab: boolean;
    waiverType: string;
    tradeDeadlineWeek: boolean;
  };
  add: PlayerDossier;
  drop: PlayerDossier;
  gain: { weekGainPoints: number; weekGainGames: number; rosGain: number; categoryGain: number | null };
  budget: BudgetDecision;
  teamNeeds: string[];
  live: LiveNote | null;
};

export type DossierContext = {
  settings: LeagueSettings;
  date: string;
  weekEnd: string;
  days: DaySlot[];
  daysLeftInWeek: number;
  weeksLeft: number;
  tradeDeadlineWeek: boolean;
  isPoints: boolean;
  categories: string[];
  pool: CategoryPool;
  weights: Record<string, number>;
  roster: LineupPlayer[];
  windows: Map<string, StatWindows>;
  athletes: EspnAthlete[];
  injuriesByTeam: Map<string, InjuryReport[]>;
  addsRemaining: number | null;
  valueOf: (perGameStats: Record<string, number>, points: number | null) => number | null;
  quickValue: (playerKey: string) => number | null;
};

export function perGame(ps: PlayerStats | undefined): PerGame | null {
  if (!ps) return null;
  const gp = ps.stats.gp ?? ps.stats["0"];
  if (!gp) return null;
  const stats: Record<string, number> = {};
  for (const [key, total] of Object.entries(ps.stats)) {
    const name = key.toUpperCase();
    stats[name] = name.endsWith("%") ? total : total / gp;
  }
  const minutesTotal = ps.stats.min ?? ps.stats["2"];
  return {
    gp,
    minutes: minutesTotal != null ? minutesTotal / gp : null,
    stats,
    points: ps.points != null ? ps.points / gp : null,
  };
}

function mean(values: Array<number | null | undefined>): number | null {
  const nums = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function isOut(status: string | null): boolean {
  return Boolean(status && OUT_STATUSES.has(status.toUpperCase()));
}

export async function buildContext(opts: {
  settings: LeagueSettings;
  date: string;
  roster: LineupPlayer[];
  windows: Map<string, StatWindows>;
  addsRemaining: number | null;
}): Promise<DossierContext> {
  const { settings, date, roster, windows } = opts;
  const weekEnd = weekEndSunday(date);
  const weekDates = datesBetween(date, weekEnd);
  const isPoints = /point/i.test(settings.scoringType) || Object.keys(settings.statModifiers).length > 0;
  const categories = settings.statCategories
    .map((s) => s.displayName.toUpperCase())
    .filter((name) => !NON_SCORING.has(name));

  const perGameRows = [...windows.values()]
    .map((w) => perGame(w.season)?.stats)
    .filter((row): row is Record<string, number> => Boolean(row));
  const pool = isPoints ? {} : categoryPool(perGameRows, categories);

  const rosterRows = roster
    .map((p) => perGame(windows.get(p.playerKey)?.season)?.stats)
    .filter((row): row is Record<string, number> => Boolean(row));
  const ourAvg: Record<string, number> = {};
  const poolMean: Record<string, number> = {};
  for (const cat of categories) {
    ourAvg[cat] = mean(rosterRows.map((r) => r[cat])) ?? 0;
    poolMean[cat] = pool[cat]?.mean ?? 0;
  }
  const weights = isPoints ? {} : categoryWeights(ourAvg, poolMean);

  const valueOf = (stats: Record<string, number>, points: number | null): number | null => {
    if (isPoints) {
      const fromModifiers = fantasyPointsFor(stats, settings.statModifiers);
      return fromModifiers ?? points;
    }
    const z = categoryZ(stats, pool);
    if (!Object.keys(z).length) return null;
    return Object.entries(z).reduce((sum, [cat, v]) => sum + (weights[cat] ?? 1) * v, 0);
  };

  const quickValue = (playerKey: string): number | null => {
    const w = windows.get(playerKey);
    const month = perGame(w?.lastMonth);
    const season = perGame(w?.season);
    const parts = [
      [month ? valueOf(month.stats, month.points) : null, 0.6],
      [season ? valueOf(season.stats, season.points) : null, 0.4],
    ] as Array<[number | null, number]>;
    let total = 0;
    let weight = 0;
    for (const [v, wgt] of parts) {
      if (v == null) continue;
      total += v * wgt;
      weight += wgt;
    }
    return weight ? total / weight : null;
  };

  const [athletes, injuries, ...playing] = await Promise.all([
    athleteIndex(),
    leagueInjuries(),
    ...weekDates.map((d) => nbaTeamsPlayingOn(d)),
  ]);

  const teamByAthlete = new Map(athletes.map((a) => [a.id, a.teamAbbr]));
  const injuriesByTeam = new Map<string, InjuryReport[]>();
  for (const report of injuries) {
    const team = teamByAthlete.get(report.athleteId);
    if (!team) continue;
    const list = injuriesByTeam.get(team) ?? [];
    list.push(report);
    injuriesByTeam.set(team, list);
  }

  const startingSlots = settings.rosterPositions
    .filter((p) => !BENCH_SLOTS.has(p.position))
    .reduce((sum, p) => sum + p.count, 0);

  const days: DaySlot[] = weekDates.map((d, i) => {
    const teamsPlaying = playing[i] ?? new Set<string>();
    const withGame = roster.filter(
      (p) => teamsPlaying.has(normalizeAbbr(p.editorialTeamAbbr)) && !isOut(p.status),
    );
    const values = withGame.map((p) => quickValue(p.playerKey) ?? 0);
    return {
      date: d,
      teamsPlaying,
      openSlots: Math.max(0, startingSlots - withGame.length),
      lowestStarterProj: withGame.length >= startingSlots ? Math.min(...values) : 0,
    };
  });

  return {
    settings,
    date,
    weekEnd,
    days,
    daysLeftInWeek: weekDates.length,
    weeksLeft: settings.endDate ? weeksBetween(date, settings.endDate) : 10,
    tradeDeadlineWeek: Boolean(settings.tradeEndDate && weekEndSunday(settings.tradeEndDate) === weekEnd),
    isPoints,
    categories,
    pool,
    weights,
    roster,
    windows,
    athletes,
    injuriesByTeam,
    addsRemaining: opts.addsRemaining,
    valueOf,
    quickValue,
  };
}

/** Days as they would look if `dropKey` left the roster: one more open slot on his game days. */
function daysWithout(ctx: DossierContext, dropKey: string): DaySlot[] {
  const drop = ctx.roster.find((p) => p.playerKey === dropKey);
  if (!drop) return ctx.days;
  const team = normalizeAbbr(drop.editorialTeamAbbr);
  return ctx.days.map((day) =>
    day.teamsPlaying.has(team) && !isOut(drop.status) ? { ...day, openSlots: day.openSlots + 1 } : day,
  );
}

async function teammatesOut(ctx: DossierContext, athlete: EspnAthlete | null, positions: string[]): Promise<TeammateOut[]> {
  if (!athlete) return [];
  const reports = (ctx.injuriesByTeam.get(athlete.teamAbbr) ?? [])
    .filter((r) => r.athleteId !== athlete.id && INJURED_STATUSES.test(r.status))
    .sort((a, b) => Number(positionsOverlap(b.position, positions)) - Number(positionsOverlap(a.position, positions)))
    .slice(0, 3);
  return Promise.all(
    reports.map(async (r) => {
      const log = await gameLog(r.athleteId);
      const values = log.map((line) => {
        const stats = toYahooStats(line);
        return ctx.valueOf(stats, null);
      });
      return {
        name: r.name,
        position: r.position,
        status: r.status,
        returnDate: r.returnDate,
        comment: r.comment,
        seasonMinutes: mean(log.map((l) => l.minutes)),
        seasonValue: mean(values),
      };
    }),
  );
}

export async function buildPlayerDossier(
  ctx: DossierContext,
  player: RosterPlayer,
  days: DaySlot[] = ctx.days,
  confirmedRole = false,
): Promise<PlayerDossier> {
  const team = normalizeAbbr(player.editorialTeamAbbr);
  const windows = ctx.windows.get(player.playerKey) ?? {};
  const season = perGame(windows.season);
  const month = perGame(windows.lastMonth);
  const week = perGame(windows.lastWeek);

  const athlete = matchAthlete(ctx.athletes, player.name, team);
  const [log, news, mates] = await Promise.all([
    athlete ? gameLog(athlete.id) : Promise.resolve([]),
    athlete ? playerNews(athlete.id, player.name) : Promise.resolve([]),
    teammatesOut(ctx, athlete, player.eligiblePositions),
  ]);

  const recentGames = log.slice(0, 5).map((line) => ({
    date: line.date,
    opponent: line.opponent,
    minutes: line.minutes,
    value: ctx.valueOf(toYahooStats(line), null),
  }));

  const seasonAvg = season ? ctx.valueOf(season.stats, season.points) : mean(log.map((l) => ctx.valueOf(toYahooStats(l), null)));
  const lastMonthAvg = month ? ctx.valueOf(month.stats, month.points) : null;
  const last5Avg = mean(recentGames.map((g) => g.value)) ?? (week ? ctx.valueOf(week.stats, week.points) : null);
  const recentMinutes = mean(recentGames.map((g) => g.minutes)) ?? month?.minutes ?? null;
  const seasonMinutes = season?.minutes ?? mean(log.map((l) => l.minutes));

  const projection = projectPerGame({
    last5Avg,
    lastMonthAvg,
    seasonAvg,
    recentMinutes,
    seasonMinutes,
    teammateOutAtPosition: mates.some((m) => positionsOverlap(m.position, player.eligiblePositions)),
    confirmedRole,
  });

  return {
    playerKey: player.playerKey,
    name: player.name,
    team,
    positions: player.eligiblePositions,
    status: player.status,
    statusFull: player.statusFull,
    percentOwned: player.percentOwned,
    hasRecentNotes: player.hasRecentNotes,
    projection: {
      perGame: projection.perGame,
      last5Avg,
      lastMonthAvg,
      seasonAvg,
      recentMinutes,
      seasonMinutes,
      minutesTrend: projection.minutesTrend,
      roleChange: projection.roleChange,
    },
    recentGames,
    news,
    teammatesOut: mates,
    gamesThisWeek: days.filter((d) => d.teamsPlaying.has(team)).map((d) => d.date),
    usableGames: usableGames(team, projection.perGame, days),
  };
}

function teamNeeds(ctx: DossierContext): string[] {
  if (!ctx.isPoints) {
    return Object.entries(ctx.weights)
      .filter(([, w]) => w >= 1.2)
      .sort((a, b) => b[1] - a[1])
      .map(([cat]) => cat);
  }
  const counts = new Map<string, number>();
  for (const player of ctx.roster) {
    for (const pos of player.eligiblePositions) counts.set(pos, (counts.get(pos) ?? 0) + 1);
  }
  return ["PG", "SG", "SF", "PF", "C"].filter((pos) => (counts.get(pos) ?? 0) < 2);
}

export async function buildPairDossier(
  ctx: DossierContext,
  add: RosterPlayer,
  drop: LineupPlayer,
  live: LiveNote | null = null,
): Promise<PairDossier> {
  const days = daysWithout(ctx, drop.playerKey);
  const [addD, dropD] = await Promise.all([
    buildPlayerDossier(ctx, add, days, live?.lasting === true),
    buildPlayerDossier(ctx, drop, days),
  ]);

  const gain = pointsGain({
    addPerGame: addD.projection.perGame,
    addGames: addD.usableGames,
    dropPerGame: dropD.projection.perGame,
    dropGames: dropD.usableGames,
    weeksLeft: ctx.weeksLeft,
  });

  const addSeason = perGame(ctx.windows.get(add.playerKey)?.season);
  const dropSeason = perGame(ctx.windows.get(drop.playerKey)?.season);
  const catGain =
    !ctx.isPoints && addSeason && dropSeason
      ? categoryGain(categoryZ(addSeason.stats, ctx.pool), categoryZ(dropSeason.stats, ctx.pool), ctx.weights)
      : null;

  const budget = decideBudget({
    addsRemaining: ctx.addsRemaining,
    daysLeftInWeek: ctx.daysLeftInWeek,
    weekGainGames: gain.weekGainGames,
    weekGainPoints: gain.weekGainPoints,
    rosGain: gain.rosGain,
    roleChange: addD.projection.roleChange,
    tradeDeadlineWeek: ctx.tradeDeadlineWeek,
  });

  return {
    league: {
      scoringType: ctx.settings.scoringType,
      isPointsLeague: ctx.isPoints,
      categories: ctx.categories,
      weekEnd: ctx.weekEnd,
      daysLeftInWeek: ctx.daysLeftInWeek,
      weeksLeft: Math.round(ctx.weeksLeft * 10) / 10,
      addsRemaining: ctx.addsRemaining,
      maxWeeklyAdds: ctx.settings.maxWeeklyAdds,
      usesFaab: ctx.settings.usesFaab,
      waiverType: ctx.settings.waiverType,
      tradeDeadlineWeek: ctx.tradeDeadlineWeek,
    },
    add: addD,
    drop: dropD,
    gain: { ...gain, categoryGain: catGain },
    budget,
    teamNeeds: teamNeeds(ctx),
    live,
  };
}
