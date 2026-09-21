import { eq } from "drizzle-orm";
import { yahooForUser } from "../auth/yahoo-client.js";
import { db } from "../db/index.js";
import { teams } from "../db/schema.js";
import { nbaTeamsPlayingOn, teamHasGame } from "../nba/schedule.js";
import type { LineupPlayer } from "../lineup/solver.js";
import type { LeagueSettings } from "../yahoo/types.js";
import type { YahooClient } from "../yahoo/client.js";

export async function loadTeam(teamId: string) {
  const team = await db.select().from(teams).where(eq(teams.id, teamId)).then((rows) => rows[0]);
  if (!team) throw new Error(`Unknown team ${teamId}`);
  const yahoo = await yahooForUser(team.userId);
  return { team, yahoo };
}

export function statNameMap(settings: LeagueSettings): Map<string, string> {
  return new Map(settings.statCategories.map((s) => [s.statId, s.displayName || s.name]));
}

export async function rosterWithContext(
  yahoo: YahooClient,
  opts: {
    teamKey: string;
    leagueKey: string;
    date: string;
    settings: LeagueSettings;
  },
): Promise<LineupPlayer[]> {
  const [roster, playing] = await Promise.all([
    yahoo.roster(opts.teamKey, opts.date),
    nbaTeamsPlayingOn(opts.date),
  ]);

  const keys = roster.players.map((p) => p.playerKey);
  const stats = await yahoo.playerStats(
    opts.leagueKey,
    keys,
    { type: "lastweek" },
    statNameMap(opts.settings),
  );
  const season = await yahoo.playerStats(
    opts.leagueKey,
    keys,
    { type: "season" },
    statNameMap(opts.settings),
  );
  const weekByKey = new Map(stats.map((s) => [s.playerKey, s]));
  const seasonByKey = new Map(season.map((s) => [s.playerKey, s]));

  return roster.players.map((player) => {
    const week = weekByKey.get(player.playerKey);
    const seas = seasonByKey.get(player.playerKey);
    return {
      ...player,
      hasGame: teamHasGame(player.editorialTeamAbbr, playing, player.isStarting),
      recentPoints: week?.points ?? seas?.points ?? 0,
    };
  });
}
