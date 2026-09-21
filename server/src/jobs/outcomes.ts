import { and, eq, isNull, lt } from "drizzle-orm";
import { db } from "../db/index.js";
import { teams, waiverDecisions } from "../db/schema.js";
import { perGame } from "../waivers/dossier.js";
import { loadTeam, statNameMap } from "./context.js";

const SETTLE_DAYS = 7;
const BATCH = 20;

/**
 * A week after each decision, record what the add and the drop actually did
 * so we can see whether the brain is any good. Uses Yahoo's last-week window.
 */
export async function runOutcomeBackfill(teamId: string): Promise<Record<string, unknown>> {
  const cutoff = new Date(Date.now() - SETTLE_DAYS * 24 * 60 * 60 * 1000);
  const due = await db
    .select()
    .from(waiverDecisions)
    .where(and(eq(waiverDecisions.teamId, teamId), isNull(waiverDecisions.outcomeAt), lt(waiverDecisions.createdAt, cutoff)))
    .limit(BATCH);

  await db.update(teams).set({ lastOutcomeRunAt: new Date() }).where(eq(teams.id, teamId));
  if (!due.length) return { settled: 0 };

  const { team, yahoo } = await loadTeam(teamId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  const keys = [...new Set(due.flatMap((d) => [d.addPlayerKey, d.dropPlayerKey].filter((k): k is string => Boolean(k))))];
  const stats = await yahoo.playerStats(team.leagueKey, keys, { type: "lastweek" }, statNameMap(settings));
  const byKey = new Map(stats.map((s) => [s.playerKey, s]));

  for (const decision of due) {
    const add = perGame(byKey.get(decision.addPlayerKey));
    const drop = decision.dropPlayerKey ? perGame(byKey.get(decision.dropPlayerKey)) : null;
    const addTotal = byKey.get(decision.addPlayerKey)?.points ?? null;
    const dropTotal = decision.dropPlayerKey ? byKey.get(decision.dropPlayerKey)?.points ?? null : null;
    await db
      .update(waiverDecisions)
      .set({
        outcomeAt: new Date(),
        outcome: {
          window: "lastweek",
          add: { games: add?.gp ?? 0, points: addTotal, perGame: add?.points ?? null, stats: add?.stats ?? {} },
          drop: { games: drop?.gp ?? 0, points: dropTotal, perGame: drop?.points ?? null, stats: drop?.stats ?? {} },
          delta: addTotal != null && dropTotal != null ? addTotal - dropTotal : null,
        },
      })
      .where(eq(waiverDecisions.id, decision.id));
  }
  return { settled: due.length };
}
