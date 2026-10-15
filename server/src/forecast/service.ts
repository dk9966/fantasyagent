import { and, desc, eq, gt, lt, max } from "drizzle-orm";
import { db } from "../db/index.js";
import { playerForecasts, playerIntel } from "../db/schema.js";
import { todayInNewYork } from "../dates.js";
import type { StatLine } from "../draft/categories.js";
import { foldAdjustments, INTEL_WINDOW_DAYS, type IntelFact } from "../intel/adjustments.js";
import { PlayerIndex } from "../intel/match.js";
import type { Adjustment } from "../projections/blend.js";
import { ageOn, isFresh, isRookie } from "./features.js";
import { inSeasonForecast, type InSeasonForecast } from "./inseason.js";
import { liveSeason, type LivePlayer } from "./live.js";
import fitted from "./model.json" with { type: "json" };
import type { ForecastModel } from "./model.js";
import { preseasonForecast, type PreseasonForecast } from "./preseason.js";
import { headline, isNoise, toneOf, type Tone } from "./tone.js";
import type { ForecastInput } from "./types.js";

const model = fitted as ForecastModel;
/** News kinds that mean the preseason line describes a different job. */
const ROLE_KINDS = new Set(["role", "minutes", "trade"]);
const MIN_ROLE_CONFIDENCE = 0.5;

export type CurrentForecast = InSeasonForecast & {
  played: number;
  teamGames: number;
  freshRole: boolean;
  gamesOut: number;
  news: string[];
};

type PlayerNews = { adjustment: Adjustment; role: boolean; summaries: string[] };

/** Recent intel facts, matched to forecast players by name, folded into games out and a role flag. */
async function recentNews(players: LivePlayer[], now: Date): Promise<Map<string, PlayerNews>> {
  const since = new Date(now.getTime() - INTEL_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({
      playerName: playerIntel.playerName,
      kind: playerIntel.kind,
      direction: playerIntel.direction,
      adjustment: playerIntel.adjustment,
      confidence: playerIntel.confidence,
      summary: playerIntel.summary,
      publishedAt: playerIntel.publishedAt,
    })
    .from(playerIntel)
    .where(gt(playerIntel.publishedAt, since))
    .orderBy(desc(playerIntel.publishedAt));
  const index = new PlayerIndex(players.map((p) => ({ key: p.input.playerKey, name: p.input.name, team: p.input.team })));

  const facts: IntelFact[] = [];
  const out = new Map<string, PlayerNews>();
  for (const row of rows) {
    const key = index.find(row.playerName)?.key;
    if (!key) continue;
    facts.push({ ...row, playerKey: key, adjustment: row.adjustment as Adjustment });
    const news = out.get(key) ?? { adjustment: {}, role: false, summaries: [] };
    if (ROLE_KINDS.has(row.kind) && row.direction !== "neutral" && row.confidence >= MIN_ROLE_CONFIDENCE) news.role = true;
    if (row.kind !== "mention" && news.summaries.length < 3) news.summaries.push(row.summary);
    out.set(key, news);
  }
  for (const [key, adjustment] of foldAdjustments(facts)) out.get(key)!.adjustment = adjustment;
  return out;
}

/** The preseason line as it stood the day before the opener, so in-season updates start from what was known then. */
async function openingLines(season: string, openingDay: string): Promise<Map<string, { input: ForecastInput; preseason: PreseasonForecast }>> {
  const [last] = await db
    .select({ asOf: max(playerForecasts.asOf) })
    .from(playerForecasts)
    .where(and(eq(playerForecasts.season, season), lt(playerForecasts.asOf, openingDay)));
  if (!last?.asOf) return new Map();
  const rows = await db
    .select({ playerKey: playerForecasts.playerKey, input: playerForecasts.input, preseason: playerForecasts.preseason })
    .from(playerForecasts)
    .where(and(eq(playerForecasts.season, season), eq(playerForecasts.asOf, last.asOf)));
  return new Map(rows.map((r) => [r.playerKey, { input: r.input as ForecastInput, preseason: r.preseason as PreseasonForecast }]));
}

function current(
  player: LivePlayer,
  input: ForecastInput,
  prior: PreseasonForecast,
  completed: number,
  schedule: number[],
  news: PlayerNews | undefined,
): CurrentForecast {
  const games = Object.entries(player.games)
    .filter(([period]) => Number(period) <= completed)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, line]) => line);
  const teamGames = schedule.filter((p) => p <= completed).length;
  const left = schedule.length - teamGames;
  const gamesOut = news?.adjustment.outForSeason ? left : Math.min(left, news?.adjustment.gamesOut ?? 0);
  const freshRole = isFresh(input) || Boolean(news?.role);
  const update = inSeasonForecast(prior, { games, teamGames, seasonGames: schedule.length }, model, { freshRole, gamesOut });
  return { ...update, played: games.length, teamGames, freshRole, gamesOut, news: news?.summaries ?? [] };
}

/** Rebuild today's forecast for every projected player and store it. */
export async function refreshForecasts(now = new Date()): Promise<Record<string, unknown>> {
  const today = todayInNewYork(now);
  const live = await liveSeason(today);
  const preseason = today < live.openingDay;
  const season = String(live.season);

  const frozen = preseason ? new Map() : await openingLines(season, live.openingDay);
  const news = preseason ? new Map<string, PlayerNews>() : await recentNews(live.players, now);
  const completed = Math.max(0, ...live.days.filter((d) => d.date < today).map((d) => d.period));

  const rows = live.players.map((player) => {
    const opening = frozen.get(player.input.playerKey);
    const input = opening?.input ?? player.input;
    const line = opening?.preseason ?? preseasonForecast(input, live.openingDay, model);
    const schedule = live.teamGames[player.input.team] ?? [];
    return {
      season,
      playerKey: input.playerKey,
      asOf: today,
      name: input.name,
      team: player.input.team,
      positions: player.positions,
      input: input as unknown as Record<string, unknown>,
      preseason: line as unknown as Record<string, unknown>,
      current: preseason
        ? null
        : (current(player, input, line, completed, schedule, news.get(input.playerKey)) as unknown as Record<string, unknown>),
    };
  });

  await db.delete(playerForecasts).where(and(eq(playerForecasts.season, season), eq(playerForecasts.asOf, today)));
  if (rows.length) await db.insert(playerForecasts).values(rows);
  return { season, asOf: today, players: rows.length, phase: preseason ? "preseason" : "in-season" };
}

export async function forecastSeasons(): Promise<string[]> {
  const rows = await db.selectDistinct({ season: playerForecasts.season }).from(playerForecasts);
  return rows.map((r) => r.season);
}

export async function latestForecastDate(): Promise<string | null> {
  const [row] = await db.select({ asOf: max(playerForecasts.asOf) }).from(playerForecasts);
  return row?.asOf ?? null;
}

export type ForecastRow = {
  playerKey: string;
  name: string;
  team: string;
  positions: string[];
  marketRank: number | null;
  projectionRank: number;
  age: number | null;
  teamChanged: boolean;
  rookie: boolean;
  baseline: { perGame: StatLine; gp: number };
  preseason: PreseasonForecast;
  current: CurrentForecast | null;
  tone: Tone;
  headlines: string[];
};

/** The newest stored forecast, one row per player, ordered by the market. */
export async function latestForecasts(): Promise<{ season: string; asOf: string; fittedOn: number[]; players: ForecastRow[] } | null> {
  const [latest] = await db
    .select({ season: playerForecasts.season, asOf: playerForecasts.asOf })
    .from(playerForecasts)
    .orderBy(desc(playerForecasts.season), desc(playerForecasts.asOf))
    .limit(1);
  if (!latest) return null;
  const rows = await db
    .select()
    .from(playerForecasts)
    .where(and(eq(playerForecasts.season, latest.season), eq(playerForecasts.asOf, latest.asOf)));

  const players = rows.map((row): ForecastRow => {
    const input = row.input as unknown as ForecastInput;
    const titles = [...new Set((input.headlines ?? []).map(headline))].filter((t) => !isNoise(t));
    return {
      playerKey: row.playerKey,
      name: row.name,
      team: row.team,
      positions: row.positions,
      marketRank: input.marketRank,
      projectionRank: input.projectionRank,
      age: ageOn(input.birthDate, latest.asOf),
      teamChanged: input.teamChanged,
      rookie: isRookie(input),
      baseline: input.baseline,
      preseason: row.preseason as unknown as PreseasonForecast,
      current: row.current as unknown as CurrentForecast | null,
      tone: toneOf(input.headlines ?? []),
      headlines: titles.slice(0, 5),
    };
  });
  players.sort((a, b) => (a.marketRank ?? Infinity) - (b.marketRank ?? Infinity) || a.projectionRank - b.projectionRank);
  return { season: latest.season, asOf: latest.asOf, fittedOn: model.fittedOn, players };
}
