import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { proposals, teams } from "../db/schema.js";
import { isIsoDate, todayInNewYork } from "../dates.js";
import { ensureLocks, lockMap } from "../locks.js";
import { suggestTrades } from "../trades/suggest.js";
import { loadTeam, rosterWithContext } from "./context.js";

export async function runTradeScan(teamId: string): Promise<Record<string, unknown>> {
  const { team, yahoo } = await loadTeam(teamId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  const date = isIsoDate(settings.editKey) ? settings.editKey : todayInNewYork();
  const leagueTeams = await yahoo.leagueTeams(team.leagueKey);
  const ourPlayers = await rosterWithContext(yahoo, {
    teamKey: team.teamKey,
    leagueKey: team.leagueKey,
    date,
    settings,
  });
  await ensureLocks(team.id, ourPlayers.map((p) => p.playerKey));
  const locks = await lockMap(team.id);
  const ours = ourPlayers.map((p) => ({ ...p, locked: locks.get(p.playerKey) ?? true }));

  const others = [];
  for (const other of leagueTeams) {
    if (other.teamKey === team.teamKey) continue;
    const players = await rosterWithContext(yahoo, {
      teamKey: other.teamKey,
      leagueKey: team.leagueKey,
      date,
      settings,
    });
    others.push({ teamKey: other.teamKey, name: other.name, players });
  }

  const ideas = suggestTrades({
    ourTeamKey: team.teamKey,
    ourPlayers: ours,
    others,
  });

  let created = 0;
  for (const idea of ideas.slice(0, 3)) {
    const pending = await db
      .select()
      .from(proposals)
      .where(and(eq(proposals.teamId, team.id), eq(proposals.kind, "trade"), eq(proposals.status, "pending")));
    const dup = pending.some((row) => {
      const payload = row.payload as { receive?: Array<{ playerKey: string }> };
      return payload.receive?.[0]?.playerKey === idea.receive[0]?.playerKey;
    });
    if (dup) continue;
    await db.insert(proposals).values({
      teamId: team.id,
      kind: "trade",
      status: "pending",
      payload: {
        counterpartyTeamKey: idea.counterpartyTeamKey,
        counterpartyName: idea.counterpartyName,
        send: idea.send,
        receive: idea.receive,
      },
      rationale: idea.rationale,
      evidence: { score: idea.score },
    });
    created += 1;
  }

  await db.update(teams).set({ lastTradeRunAt: new Date() }).where(eq(teams.id, team.id));
  return { created, scanned: others.length };
}
