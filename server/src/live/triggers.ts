import type { LiveGame, LivePlayer } from "../nba/espn.js";

/**
 * Turns successive box scores of one in-progress game into the moments worth
 * a lookup. Pure: the watcher keeps the returned track and passes it back on
 * the next poll, so each moment fires once per game.
 */

export type LiveEventKind = "exit" | "scratch" | "surge";

export type LiveEvent = {
  kind: LiveEventKind;
  gameId: string;
  player: LivePlayer;
  /** What the box score shows, in one plain sentence. */
  detail: string;
};

export type GameTrack = {
  /** Minutes so far and the game minute they last went up, by ESPN id. */
  players: Map<string, { minutes: number; lastPlayed: number }>;
  fired: Set<string>;
};

/** A starter's normal rest is 6 to 8 game minutes; longer than this and he may be done. */
export const EXIT_IDLE_MINUTES = 10;
const EXIT_MIN_MINUTES = 4;
const SURGE_AFTER_MINUTES = 18;
export const SURGE_PACE = 30;
const BLOWOUT_MARGIN = 20;
const BLOWOUT_AFTER_MINUTES = 30;
const COACH_DECISION = /coach/i;

const MINUTE_MS = 60 * 1000;
/** With nothing left to tip and no season schedule, look again later; the slate rolls over overnight. */
export const SLATE_RECHECK_MS = 60 * MINUTE_MS;
/** The season schedule is known and has no games left. A makeup can still be added. */
export const SEASON_RECHECK_MS = 24 * SLATE_RECHECK_MS;
/** A game that tipped off this recently should still be on the scoreboard. */
const UNDERWAY_MS = 4 * 60 * MINUTE_MS;
/** Empty scoreboard while a game should be on: the fetch likely failed. */
const SCOREBOARD_RETRY_MS = 5 * MINUTE_MS;

/**
 * When to read the scoreboard again if nothing is in progress.
 * Tips still ahead on today's slate come first, then the next tip on the
 * season schedule. An empty scoreboard during a game that should be underway
 * is treated as a failed fetch. An hour later when the schedule could not be
 * loaded, a day later when the season has no games left.
 */
export function nextWake(games: LiveGame[], now: number, seasonTips: number[] | null = null): number {
  const known = (seasonTips ?? []).filter(Number.isFinite);
  const underway = known.some((t) => t <= now && now - t < UNDERWAY_MS);
  if (!games.length && underway) return now + SCOREBOARD_RETRY_MS;

  const slateTips = games
    .filter((g) => g.state === "pre")
    .map((g) => Date.parse(g.startsAt))
    .filter(Number.isFinite);
  const tips = [...slateTips, ...known.filter((t) => t > now)];
  if (tips.length) return Math.max(now + MINUTE_MS, Math.min(...tips));
  return now + (seasonTips ? SEASON_RECHECK_MS : SLATE_RECHECK_MS);
}

export function trackGame(opts: {
  prev: GameTrack | undefined;
  game: LiveGame;
  players: LivePlayer[];
  /** ESPN ids of players who logged rotation minutes in the last few days. */
  regulars: Set<string>;
}): { track: GameTrack; events: LiveEvent[] } {
  const { prev, game, players, regulars } = opts;
  const tracked: GameTrack["players"] = new Map();
  const fired = new Set(prev?.fired);
  const events: LiveEvent[] = [];
  const garbageTime = game.margin >= BLOWOUT_MARGIN && game.elapsed >= BLOWOUT_AFTER_MINUTES;

  const fire = (kind: LiveEventKind, player: LivePlayer, detail: string) => {
    const key = `${kind}:${player.espnId}`;
    if (fired.has(key)) return;
    fired.add(key);
    events.push({ kind, gameId: game.id, player, detail });
  };

  for (const p of players) {
    const before = prev?.players.get(p.espnId);
    const lastPlayed = !before || p.minutes > before.minutes ? game.elapsed : before.lastPlayed;
    tracked.set(p.espnId, { minutes: p.minutes, lastPlayed });

    if (p.didNotPlay) {
      if (regulars.has(p.espnId) && !COACH_DECISION.test(p.reason)) {
        const reason = p.reason ? p.reason.toLowerCase() : "no reason listed";
        fire("scratch", p, `${p.name} (${p.team}) is out tonight (${reason}) after playing rotation minutes this week.`);
      }
      continue;
    }
    if (garbageTime || p.ejected) continue;

    const idle = game.elapsed - lastPlayed;
    if (p.starter && p.minutes >= EXIT_MIN_MINUTES && idle >= EXIT_IDLE_MINUTES) {
      fire("exit", p, `${p.name} (${p.team}) started, played ${p.minutes} minutes, and has sat the last ${Math.round(idle)} game minutes.`);
    }

    const pace = game.elapsed > 0 ? (p.minutes / game.elapsed) * 48 : 0;
    if (!p.starter && game.elapsed >= SURGE_AFTER_MINUTES && pace >= SURGE_PACE) {
      fire("surge", p, `${p.name} (${p.team}) came off the bench and has ${p.minutes} minutes through ${Math.round(game.elapsed)} game minutes, a ${Math.round(pace)}-minute pace.`);
    }
  }

  return { track: { players: tracked, fired }, events };
}
