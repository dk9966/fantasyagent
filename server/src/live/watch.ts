import { and, eq, like } from "drizzle-orm";
import { addDays, hourInNewYork, todayInNewYork } from "../dates.js";
import { db } from "../db/index.js";
import { intelItems, intelSources, teams } from "../db/schema.js";
import { isLocalTeam } from "../draft/local.js";
import { env } from "../env.js";
import { loadTeam } from "../jobs/context.js";
import { runWaiverScan, type LiveLead } from "../jobs/waivers.js";
import { log } from "../log.js";
import { invalidate } from "../cache.js";
import { gameLog, leagueInjuries, liveBoxScore, liveScoreboard, normalizeName, type LiveGame, type LivePlayer } from "../nba/espn.js";
import { nextTip, seasonSchedule } from "../nba/schedule.js";
import { notify } from "../notify.js";
import type { LiveNote } from "../waivers/dossier.js";
import type { YahooClient } from "../yahoo/client.js";
import { buildBoard, findOnBoard, scopeEvents, wireAdds, type LeagueBoard } from "./board.js";
import { boardFromSaved, readSavedLeague } from "./saved-league.js";
import { alertInjuries, injuriesOnBoard, injuryKey, injuryText, type InjuryHit } from "./news.js";
import { lookUp, type Finding } from "./lookup.js";
import { leagueNotes, reportExists, saveGameReport, type GameReport } from "./report.js";
import { nextWake, trackGame, type GameTrack, type LiveEvent } from "./triggers.js";

const SOURCE = "grok_live";
const MIN_CONFIDENCE = 0.5;
const REGULAR_MINUTES = 20;
const REGULAR_WITHIN_DAYS = 4;
/** Late games run past midnight Eastern; until this hour they belong to yesterday's slate. */
const SLATE_ROLLOVER_HOUR = 6;

const tracks = new Map<string, GameTrack>();
const reportTries = new Map<string, number>();
/** Prior slate whose finished games are all on disk. */
let priorCaught: string | null = null;
let running = false;
let sleepUntil = 0;
let gamesOn = false;
let lastNewsAt = 0;
const NEWS_MS = 10 * 60 * 1000;
/** A final box can lag the buzzer. Look again soon, and give up after a few tries. */
const REPORT_RETRY_MS = 2 * 60 * 1000;
const REPORT_TRIES = 5;

/** True after a poll finds a game in progress, until the next poll finds none. */
export function liveGamesOn(): boolean {
  return gamesOn;
}

/** Rosters and the wire move during the night, but not minute to minute. */
const BOARD_MS = 30 * 60 * 1000;
const PAGE = 25;

type LeagueSnapshot = {
  at: number;
  rosters: { teamKey: string; fantasyTeam: string; players: { name: string; nbaTeam: string }[] }[];
  wire: { name: string; nbaTeam: string }[];
};

type LoadedBoard = { teamId: string | null; teamName: string; board: LeagueBoard; openWire: boolean };

const leagueCache = new Map<string, LeagueSnapshot>();

/** False between slates and before tip-off, so the scheduler only polls while games are on. */
export function liveWatchDue(now = Date.now()): boolean {
  return now >= sleepUntil;
}

/**
 * Pull the next look earlier when the season schedule gained a tip before it.
 * Never pushes it later: a poll that already saw the scoreboard is trusted
 * until the time it chose.
 */
export async function followSchedule(now = Date.now()): Promise<void> {
  const season = await seasonSchedule(new Date(now));
  if (!season) return;
  const next = nextTip(season, now);
  if (next == null || next >= sleepUntil) return;
  sleepUntil = Math.max(now, next);
  if (sleepUntil > now) log.info("live watch moved up", { until: new Date(sleepUntil).toISOString() });
}

export function slateDate(now = new Date()): string {
  const today = todayInNewYork(now);
  return hourInNewYork(now) < SLATE_ROLLOVER_HOUR ? addDays(today, -1) : today;
}

/** One poll of every live game. Skips when the previous poll is still looking things up. */
export async function runLiveWatch(): Promise<Record<string, unknown>> {
  if (running) return { skipped: "previous poll still running" };
  running = true;
  try {
    return await poll(new Date());
  } finally {
    running = false;
  }
}

async function poll(now: Date): Promise<Record<string, unknown>> {
  const date = slateDate(now);
  const games = await liveScoreboard(date);
  const live = games.filter((g) => g.state === "in");
  for (const id of tracks.keys()) {
    if (!live.some((g) => g.id === id)) tracks.delete(id);
  }

  const watched = live.length
    ? await watchLive(live, date, now)
    : { boards: [] as LoadedBoard[], result: { live: 0 } };
  gamesOn = live.length > 0;

  let boards = watched.boards;
  if (!boards.length && (slatePending(date, games) || priorCaught !== addDays(date, -1))) {
    try {
      boards = await loadBoards(now);
    } catch (error) {
      log.warn("league board failed", { error: String(error) });
    }
  }
  const reports = (await catchUpPrior(date, boards)) + (await archiveFinished(games, date, boards));

  if (!live.length) {
    const injuries = await watchInjuries(boards, date, now);
    const season = await seasonSchedule(now);
    const scheduled = nextWake(games, now.getTime(), season ? season.map((game) => Date.parse(game.startsAt)) : null);
    const pending = slatePending(date, games) ? Math.min(now.getTime() + REPORT_RETRY_MS, scheduled) : scheduled;
    sleepUntil = injuryWindow(now) ? Math.min(pending, now.getTime() + NEWS_MS) : pending;
    if (sleepUntil - now.getTime() > 60_000) log.info("live watch sleeping", { until: new Date(sleepUntil).toISOString() });
    return { ...watched.result, reports, injuries, nextLook: new Date(sleepUntil).toISOString() };
  }
  return { ...watched.result, reports };
}

async function watchLive(
  live: LiveGame[],
  date: string,
  now: Date,
): Promise<{ boards: LoadedBoard[]; result: Record<string, unknown> }> {
  const events: LiveEvent[] = [];
  for (const game of live) {
    const players = await liveBoxScore(game.id);
    if (!players.length) continue;
    const result = trackGame({ prev: tracks.get(game.id), game, players, regulars: await regulars(players, date) });
    tracks.set(game.id, result.track);
    events.push(...result.events);
  }

  let boards: LoadedBoard[] = [];
  try {
    boards = await loadBoards(now);
  } catch (error) {
    log.warn("league board failed", { error: String(error) });
  }
  const news = await checkInjuries(boards, date, now).catch((error) => {
    log.warn("injury check failed", { error: String(error) });
    return 0;
  });
  if (!events.length) return { boards, result: { live: live.length, events: 0, injuries: news } };
  const openWire = boards.length > 0 && boards.every((b) => b.openWire);
  const relevant = boards.length ? scopeEvents(events, boards.map((b) => b.board), openWire) : events;
  if (!relevant.length) return { boards, result: { live: live.length, events: events.length, inLeague: 0 } };

  const used = await lookupsUsed(date);
  const batch = relevant.slice(0, Math.max(0, env.liveDailyLookupCap - used));
  if (batch.length < relevant.length) {
    log.warn("live lookup cap reached", { skipped: relevant.slice(batch.length).map((e) => e.detail) });
  }
  const findings = await Promise.all(
    batch.map((event) =>
      lookUp(event, date).catch((error) => {
        log.warn("live lookup failed", { event: event.detail, error: String(error) });
        return null;
      }),
    ),
  );
  await setLookupsUsed(date, used + batch.length);

  const actionable: Array<{ event: LiveEvent; finding: Finding }> = [];
  for (const [i, event] of batch.entries()) {
    const finding = findings[i];
    if (!finding) continue;
    await saveFinding(event, finding, now);
    log.info("live finding", { event: event.detail, finding: finding.summary, lasting: finding.lasting });
    if (finding.lasting && finding.confidence >= MIN_CONFIDENCE) actionable.push({ event, finding });
  }

  const scans = boards.length ? await scanLeagues(boards, actionable) : await scanTeams(actionable.map(({ event, finding }) => leadsFrom(event, finding)).flat());
  return {
    boards,
    result: { live: live.length, events: events.length, inLeague: relevant.length, lookups: batch.length, scans },
  };
}

function slatePending(date: string, games: LiveGame[]): boolean {
  return games.some((game) => game.state === "post" && game.id && !reportExists(date, game));
}

/** Yesterday's finals, once, including a server that was down at the buzzer. */
async function catchUpPrior(date: string, boards: LoadedBoard[]): Promise<number> {
  const prior = addDays(date, -1);
  if (priorCaught === prior) return 0;
  const games = await liveScoreboard(prior);
  const wrote = await archiveFinished(games, prior, boards);
  if (!slatePending(prior, games)) priorCaught = prior;
  return wrote;
}

async function archiveFinished(games: LiveGame[], date: string, boards: LoadedBoard[]): Promise<number> {
  let wrote = 0;
  for (const game of games) {
    if (game.state !== "post" || !game.id || reportExists(date, game)) continue;
    const tries = (reportTries.get(game.id) ?? 0) + 1;
    reportTries.set(game.id, tries);
    const players = await liveBoxScore(game.id);
    if (!players.length && tries < REPORT_TRIES) continue;
    const notes = await notesFor(game.id);
    const report: GameReport = { date, game, players, league: leagueNotes(players, boards), notes };
    if (!saveGameReport(report)) continue;
    reportTries.delete(game.id);
    log.info("game report written", { date, game: `${game.away.abbr}-at-${game.home.abbr}` });
    wrote += 1;
  }
  return wrote;
}

async function notesFor(gameId: string): Promise<string[]> {
  if (!/^\d+$/.test(gameId)) return [];
  try {
    const rows = await db
      .select({ body: intelItems.body })
      .from(intelItems)
      .where(and(eq(intelItems.source, SOURCE), like(intelItems.externalId, `${gameId}:%`)));
    return rows.map((row) => row.body).filter(Boolean);
  } catch (error) {
    log.warn("game report notes failed", { gameId, error: String(error) });
    return [];
  }
}

const INJURY_SOURCE = "espn_injuries";
/** The league report lands in the afternoon and again before tip, not only once a game starts. */
const INJURY_FROM_HOUR = 10;
const INJURY_UNTIL_HOUR = 23;

function injuryWindow(now: Date): boolean {
  const hour = hourInNewYork(now);
  return hour >= INJURY_FROM_HOUR && hour <= INJURY_UNTIL_HOUR;
}

/** Between games, still read the injury report. Boards stay cached for half an hour. */
async function watchInjuries(boards: LoadedBoard[], date: string, now: Date): Promise<number> {
  if (!injuryWindow(now)) return 0;
  let loaded = boards;
  if (!loaded.length) {
    try {
      loaded = await loadBoards(now);
    } catch (error) {
      log.warn("league board failed", { error: String(error) });
      return 0;
    }
  }
  return checkInjuries(loaded, date, now).catch((error) => {
    log.warn("injury check failed", { error: String(error) });
    return 0;
  });
}

/**
 * Every 10 minutes from late morning through the night: the ESPN injury report,
 * kept for anyone on a roster or the wire. A new out or doubtful on a roster
 * becomes a phone alert, and Grok checks the official report, ESPN, and
 * RotoWire for who inherits the minutes.
 */
async function checkInjuries(boards: LoadedBoard[], date: string, now: Date): Promise<number> {
  if (!boards.length || now.getTime() - lastNewsAt < NEWS_MS) return 0;
  lastNewsAt = now.getTime();
  await invalidate("espn_injuries", "nba");
  const reports = await leagueInjuries();

  const fresh: InjuryHit[] = [];
  const seen = new Set<string>();
  for (const board of boards) {
    for (const hit of injuriesOnBoard(reports, board.board)) {
      const key = injuryKey(hit.report);
      if (seen.has(key)) continue;
      seen.add(key);
      const inserted = await db
        .insert(intelItems)
        .values({
          source: INJURY_SOURCE,
          externalId: key,
          title: `${hit.player.name} is ${hit.report.status}`,
          body: [hit.report.comment, hit.report.returnDate ? `Return ${hit.report.returnDate}` : ""].filter(Boolean).join(". "),
          author: "ESPN",
          publishedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: intelItems.id });
      if (inserted.length) fresh.push(hit);
    }
  }

  const alerts = alertInjuries(fresh);
  if (!alerts.length) return fresh.length;
  await notify({
    title: alerts.length === 1 ? alerts[0]!.player.name : "Injuries",
    body: alerts.map(injuryText).join("\n"),
    priority: "high",
  });

  if (!env.xaiApiKey) return fresh.length;
  const used = await lookupsUsed(date);
  const room = Math.max(0, env.liveDailyLookupCap - used);
  const batch = alerts.slice(0, room);
  const findings = await Promise.all(
    batch.map((hit) =>
      lookUp(injuryEvent(hit), date, "official").catch((error) => {
        log.warn("injury lookup failed", { player: hit.player.name, error: String(error) });
        return null;
      }),
    ),
  );
  await setLookupsUsed(date, used + batch.length);
  const actionable = batch.flatMap((hit, i) => {
    const finding = findings[i];
    return finding && finding.lasting && finding.confidence >= MIN_CONFIDENCE ? [{ event: injuryEvent(hit), finding }] : [];
  });
  if (actionable.length) await scanLeagues(boards, actionable);
  return fresh.length;
}

function injuryEvent(hit: InjuryHit): LiveEvent {
  return {
    kind: "scratch",
    gameId: "injury",
    detail: injuryText(hit),
    player: {
      espnId: hit.report.athleteId || hit.player.name,
      name: hit.player.name,
      team: hit.player.nbaTeam,
      position: hit.report.position,
      starter: false,
      minutes: 0,
      stats: {},
      didNotPlay: true,
      reason: hit.report.comment,
      ejected: false,
    },
  };
}

async function loadBoards(now: Date): Promise<LoadedBoard[]> {
  try {
    const fantasy = (await db.select().from(teams).where(eq(teams.sport, "nba"))).filter((t) => !isLocalTeam(t));
    if (fantasy.length) return await loadYahooBoards(fantasy, now);
  } catch (error) {
    log.warn("yahoo league board failed", { error: String(error) });
  }
  return savedBoards();
}

function savedBoards(): LoadedBoard[] {
  const league = readSavedLeague();
  if (!league) return [];
  log.info("using saved league rosters", { capturedAt: league.capturedAt, teams: league.teams.length });
  return [{ teamId: null, teamName: league.mine, board: boardFromSaved(league), openWire: true }];
}

async function loadYahooBoards(fantasy: (typeof teams.$inferSelect)[], now: Date): Promise<LoadedBoard[]> {
  const snapshots = new Map<string, LeagueSnapshot>();
  for (const team of fantasy) {
    if (snapshots.has(team.leagueKey)) continue;
    const hit = leagueCache.get(team.leagueKey);
    if (hit && now.getTime() - hit.at < BOARD_MS) {
      snapshots.set(team.leagueKey, hit);
      continue;
    }
    const { yahoo } = await loadTeam(team.id);
    const leagueTeams = await yahoo.leagueTeams(team.leagueKey);
    const rosters = await Promise.all(
      leagueTeams.map(async (t) => ({
        teamKey: t.teamKey,
        fantasyTeam: t.name,
        players: (await yahoo.roster(t.teamKey)).players.map((p) => ({ name: p.name, nbaTeam: p.editorialTeamAbbr })),
      })),
    );
    const wire = (await everyFreeAgent(yahoo, team.leagueKey)).map((p) => ({ name: p.name, nbaTeam: p.editorialTeamAbbr }));
    const snapshot = { at: now.getTime(), rosters, wire };
    leagueCache.set(team.leagueKey, snapshot);
    snapshots.set(team.leagueKey, snapshot);
    log.info("league board loaded", { rosters: rosters.reduce((n, r) => n + r.players.length, 0), wire: wire.length });
  }

  return fantasy.flatMap((team) => {
    const snapshot = snapshots.get(team.leagueKey);
    if (!snapshot) return [];
    return [
      {
        teamId: team.id,
        teamName: team.name,
        openWire: false,
        board: buildBoard({
          rosters: snapshot.rosters.map((r) => ({ ...r, mine: r.teamKey === team.teamKey })),
          wire: snapshot.wire,
        }),
      },
    ];
  });
}

/** Every free agent, one Yahoo page at a time. Stops when a page repeats or comes back short. */
async function everyFreeAgent(yahoo: YahooClient, leagueKey: string) {
  const out = [];
  const seen = new Set<string>();
  for (let start = 0; start < 800; start += PAGE) {
    const rows = await yahoo.availablePlayers(leagueKey, { sort: "AR", sortType: "season", start, count: PAGE });
    const fresh = rows.filter((p) => !seen.has(p.playerKey));
    if (!fresh.length) break;
    for (const player of fresh) seen.add(player.playerKey);
    out.push(...fresh);
    if (rows.length < PAGE) break;
  }
  return out;
}

function leadTitle(leads: LiveLead[]): string {
  const first = leads[0];
  if (!first || leads.length > 1) return `Adds: ${leads.map((lead) => lead.name).join(", ")}`;
  return first.dropName ? `Add ${first.name}, drop ${first.dropName}` : `Add ${first.name}`;
}

async function scanLeagues(
  boards: LoadedBoard[],
  actionable: Array<{ event: LiveEvent; finding: Finding }>,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const entry of boards) {
    const leads: LiveLead[] = [];
    const yours: string[] = [];
    for (const { event, finding } of actionable) {
      const adds = wireAdds(event, finding.beneficiaries, entry.board, entry.openWire);
      for (const add of adds) {
        if (leads.some((lead) => normalizeName(lead.name) === normalizeName(add.name))) continue;
        leads.push({
          name: add.name,
          dropName: add.dropName ?? undefined,
          note: noteFor(event, finding, add.context),
        });
      }
      const where = findOnBoard(entry.board, event.player.name, event.player.team);
      if (where?.slot === "mine" && event.kind !== "surge" && !adds.length) yours.push(`${where.name}: ${finding.summary}`);
    }
    if (leads.length && entry.teamId) {
      out[entry.teamName] = await runWaiverScan(entry.teamId, leads).catch((error) => {
        log.warn("live scan failed", { teamId: entry.teamId, error: String(error) });
        return { error: String(error) };
      });
    } else if (leads.length) {
      await notify({
        title: leadTitle(leads),
        body: leads.map((lead) => [lead.note.context, lead.note.finding].filter(Boolean).join("\n")).join("\n\n"),
        link: env.publicClientUrl,
        priority: "urgent",
      });
      out[entry.teamName] = { notified: leads.map((lead) => lead.name) };
    } else if (yours.length) {
      await notify({ title: "Your player left the game", body: yours.join("\n"), priority: "high" });
      out[entry.teamName] = { alerted: yours };
    }
  }
  return out;
}

/** Players sitting tonight who logged rotation minutes this week; long absences are old news. */
async function regulars(players: LivePlayer[], date: string): Promise<Set<string>> {
  const since = addDays(date, -REGULAR_WITHIN_DAYS);
  const sitting = players.filter((p) => p.didNotPlay);
  const logs = await Promise.all(sitting.map((p) => gameLog(p.espnId)));
  return new Set(
    sitting
      .filter((_, i) => logs[i]!.some((g) => g.date >= since && g.date < date && g.minutes >= REGULAR_MINUTES))
      .map((p) => p.espnId),
  );
}

function noteFor(event: LiveEvent, finding: Finding, context: string | null): LiveNote {
  return {
    event: event.detail,
    finding: finding.summary,
    cause: finding.cause,
    lasting: finding.lasting,
    confidence: finding.confidence,
    sources: finding.sources,
    context,
  };
}

/** Used when the league board could not be loaded, so ownership is unknown. */
function leadsFrom(event: LiveEvent, finding: Finding): LiveLead[] {
  const names = event.kind === "surge" ? [event.player.name, ...finding.beneficiaries] : finding.beneficiaries;
  return [...new Set(names)].map((name) => ({ name, note: noteFor(event, finding, null) }));
}

async function scanTeams(leads: LiveLead[]): Promise<Record<string, unknown>> {
  if (!leads.length) return {};
  const all = await db.select().from(teams).where(eq(teams.sport, "nba"));
  const out: Record<string, unknown> = {};
  for (const team of all.filter((t) => !isLocalTeam(t))) {
    out[team.name] = await runWaiverScan(team.id, leads).catch((error) => {
      log.warn("live scan failed", { teamId: team.id, error: String(error) });
      return { error: String(error) };
    });
  }
  return out;
}

/** Kept as a news item so the intel pipeline and the boards see it too. */
async function saveFinding(event: LiveEvent, finding: Finding, now: Date): Promise<void> {
  await db
    .insert(intelItems)
    .values({
      source: SOURCE,
      externalId: `${event.gameId}:${event.kind}:${event.player.espnId}`,
      url: finding.sources[0] ?? null,
      title: finding.summary,
      body: `${event.detail} ${finding.summary}`,
      author: "Grok",
      publishedAt: now,
    })
    .onConflictDoNothing();
}

async function lookupsUsed(date: string): Promise<number> {
  const row = await db.select().from(intelSources).where(eq(intelSources.source, SOURCE)).then((rows) => rows[0]);
  return row?.meta.day === date ? Number(row.meta.lookups ?? 0) : 0;
}

async function setLookupsUsed(date: string, lookups: number): Promise<void> {
  const meta = { day: date, lookups };
  await db
    .insert(intelSources)
    .values({ source: SOURCE, lastFetchedAt: new Date(), meta })
    .onConflictDoUpdate({ target: intelSources.source, set: { lastFetchedAt: new Date(), meta } });
}
