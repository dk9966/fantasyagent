import { eq } from "drizzle-orm";
import { audit } from "../audit.js";
import { db } from "../db/index.js";
import { teams } from "../db/schema.js";
import { isIsoDate } from "../dates.js";
import { ensureLocks } from "../locks.js";
import { log } from "../log.js";
import { movesToApply, solveLineup } from "../lineup/solver.js";
import { rosterPutXml } from "../yahoo/xml.js";
import { loadTeam, rosterWithContext } from "./context.js";

export async function runLineupJob(teamId: string, dateOverride?: string): Promise<Record<string, unknown>> {
  const { team, yahoo } = await loadTeam(teamId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  const date = dateOverride || (isIsoDate(settings.editKey) ? settings.editKey : undefined);
  if (!date) {
    throw new Error("League edit key is not a date; refusing to set an NBA lineup");
  }

  const players = await rosterWithContext(yahoo, {
    teamKey: team.teamKey,
    leagueKey: team.leagueKey,
    date,
    settings,
  });
  await ensureLocks(team.id, players.map((p) => p.playerKey));

  const plan = solveLineup({
    date,
    rosterPositions: settings.rosterPositions,
    players,
  });
  const moves = movesToApply(plan, players);

  if (moves.length) {
    try {
      await yahoo.putRoster(team.teamKey, rosterPutXml(date, moves));
      await audit({
        teamId: team.id,
        userId: team.userId,
        action: "lineup.put",
        detail: { date, moves, started: plan.started, benched: plan.benched },
      });
    } catch (error) {
      log.warn("lineup put failed; recording plan only", { teamId, error: String(error) });
      await audit({
        teamId: team.id,
        userId: team.userId,
        action: "lineup.put_failed",
        detail: { date, moves, error: String(error) },
      });
      throw error;
    }
  } else {
    await audit({
      teamId: team.id,
      userId: team.userId,
      action: "lineup.unchanged",
      detail: { date, unchanged: plan.unchanged },
    });
  }

  const result = {
    date,
    started: plan.started,
    benched: plan.benched,
    unchanged: plan.unchanged,
    applied: moves.length,
  };
  await db
    .update(teams)
    .set({ lastLineupRunAt: new Date(), lastLineupResult: result })
    .where(eq(teams.id, team.id));
  return result;
}
