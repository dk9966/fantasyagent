import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { draftPicks, drafts, teams } from "../db/schema.js";
import { OUR_LEAGUE } from "../league.js";
import { loadProjections, refreshEspnProjections } from "../projections/refresh.js";
import type { LeagueSettings } from "../yahoo/types.js";

export const LOCAL_GUID = "local";
export const LOCAL_LEAGUE_KEY = "local";
/** Kept off the Yahoo season key so the two player pools never mix. */
export const LOCAL_SEASON = "local";

export function isLocalTeam(team: { leagueKey: string }): boolean {
  return team.leagueKey === LOCAL_LEAGUE_KEY;
}

export function localTeamKey(userId: string): string {
  return `local.${userId}`;
}

export function localSettings(numTeams = OUR_LEAGUE.numTeams): LeagueSettings {
  return {
    leagueKey: LOCAL_LEAGUE_KEY,
    name: OUR_LEAGUE.name,
    editKey: "",
    scoringType: OUR_LEAGUE.scoringType,
    usesFaab: false,
    waiverType: "",
    rosterPositions: OUR_LEAGUE.rosterPositions,
    maxWeeklyAdds: OUR_LEAGUE.maxWeeklyAdds,
    statCategories: OUR_LEAGUE.categories.map((name) => ({ statId: name, name, displayName: name })),
    statModifiers: {},
    tradeEndDate: OUR_LEAGUE.tradeEndDate,
    endDate: null,
    numTeams,
    draftStatus: "draft",
    draftType: "snake",
    isAuctionDraft: false,
    draftTime: OUR_LEAGUE.draftTime,
    draftPickSeconds: OUR_LEAGUE.draftPickSeconds,
  };
}

/** Names for the post-draft review when there is no Yahoo team list. */
export function localSlotNames(teamKey: string, leagueKey: string, numTeams: number): Map<string, string> {
  const names = new Map<string, string>([[teamKey, "You"]]);
  for (let slot = 1; slot <= numTeams; slot += 1) names.set(`${leagueKey}.slot.${slot}`, `Slot ${slot}`);
  return names;
}

function assertLeague(numTeams: number, rosterSize: number, draftPosition: number | null): void {
  if (!Number.isInteger(numTeams) || numTeams < 4 || numTeams > 20) {
    throw new Error("Teams must be between 4 and 20");
  }
  if (!Number.isInteger(rosterSize) || rosterSize < 8 || rosterSize > 20) {
    throw new Error("Rounds must be between 8 and 20");
  }
  if (draftPosition != null && (!Number.isInteger(draftPosition) || draftPosition < 1 || draftPosition > numTeams)) {
    throw new Error(`Your slot must be 1..${numTeams}`);
  }
}

/**
 * One local draft per user. Reopening it resumes the board.
 * Settings apply only before the first pick, or when `reset` clears the board.
 */
export async function openLocalDraft(
  userId: string,
  opts: { numTeams: number; rosterSize: number; draftPosition: number | null; reset: boolean },
): Promise<{ teamId: string }> {
  assertLeague(opts.numTeams, opts.rosterSize, opts.draftPosition);

  const teamKey = localTeamKey(userId);
  let team = await db.select().from(teams).where(eq(teams.teamKey, teamKey)).then((rows) => rows[0]);
  if (!team) {
    const [created] = await db
      .insert(teams)
      .values({
        userId,
        teamKey,
        leagueKey: LOCAL_LEAGUE_KEY,
        name: "My team",
        leagueName: OUR_LEAGUE.name,
        season: LOCAL_SEASON,
        sport: "nba",
        autoLineup: false,
      })
      .returning();
    team = created!;
  }

  const stored = await loadProjections(team.season);
  if (!stored.length) await refreshEspnProjections(team.season);

  let draft = await db.select().from(drafts).where(eq(drafts.teamId, team.id)).then((rows) => rows[0]);
  if (!draft) {
    await db.insert(drafts).values({
      teamId: team.id,
      leagueKey: LOCAL_LEAGUE_KEY,
      status: "live",
      mode: "manual",
      draftPosition: opts.draftPosition,
      numTeams: opts.numTeams,
      rosterSize: opts.rosterSize,
    });
    return { teamId: team.id };
  }

  const picks = await db.select({ id: draftPicks.id }).from(draftPicks).where(eq(draftPicks.draftId, draft.id));
  if (opts.reset || picks.length === 0) {
    if (opts.reset) await db.delete(draftPicks).where(eq(draftPicks.draftId, draft.id));
    await db
      .update(drafts)
      .set({
        status: "live",
        mode: "manual",
        draftPosition: opts.draftPosition,
        numTeams: opts.numTeams,
        rosterSize: opts.rosterSize,
        lastSyncAt: null,
        roomLeagueId: null,
        roomTeamId: null,
        updatedAt: new Date(),
      })
      .where(eq(drafts.id, draft.id));
  }

  return { teamId: team.id };
}
