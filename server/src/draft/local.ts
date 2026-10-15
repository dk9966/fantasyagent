import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { draftPicks, drafts, teams } from "../db/schema.js";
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

/** Standard 9-cat roster: 10 starters and 3 bench. Injury slots are not drafted. */
export const LOCAL_ROSTER_POSITIONS: { position: string; count: number }[] = [
  { position: "PG", count: 1 },
  { position: "SG", count: 1 },
  { position: "G", count: 1 },
  { position: "SF", count: 1 },
  { position: "PF", count: 1 },
  { position: "F", count: 1 },
  { position: "C", count: 2 },
  { position: "Util", count: 2 },
  { position: "BN", count: 3 },
];

export const LOCAL_ROSTER_SIZE = LOCAL_ROSTER_POSITIONS.reduce((sum, slot) => sum + slot.count, 0);

const NINE_CAT = ["FG%", "FT%", "3PM", "PTS", "REB", "AST", "STL", "BLK", "TO"];

export function localSettings(numTeams: number): LeagueSettings {
  return {
    leagueKey: LOCAL_LEAGUE_KEY,
    name: "Local draft",
    editKey: "",
    scoringType: "head",
    usesFaab: false,
    waiverType: "",
    rosterPositions: LOCAL_ROSTER_POSITIONS,
    maxWeeklyAdds: null,
    statCategories: NINE_CAT.map((name) => ({ statId: name, name, displayName: name })),
    statModifiers: {},
    tradeEndDate: null,
    endDate: null,
    numTeams,
    draftStatus: "draft",
    draftType: "snake",
    isAuctionDraft: false,
    draftTime: null,
    draftPickSeconds: null,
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
        leagueName: "Local draft",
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
        committedBuild: null,
        lastSyncAt: null,
        updatedAt: new Date(),
      })
      .where(eq(drafts.id, draft.id));
  }

  return { teamId: team.id };
}
