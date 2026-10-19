import { and, eq } from "drizzle-orm";
import { audit } from "../audit.js";
import { addDays, isIsoDate, todayInNewYork } from "../dates.js";
import { db } from "../db/index.js";
import { proposals, teams, waiverDecisions } from "../db/schema.js";
import type { LineupPlayer } from "../lineup/solver.js";
import { ensureLocks, lockMap } from "../locks.js";
import { env } from "../env.js";
import { waiverModel } from "../llm/model.js";
import { log } from "../log.js";
import { normalizeName } from "../nba/espn.js";
import { normalizeAbbr } from "../nba/schedule.js";
import { notify } from "../notify.js";
import { decide, type Decision } from "../waivers/decide.js";
import {
  buildContext,
  buildPairDossier,
  type DossierContext,
  type LiveNote,
  type PairDossier,
  type StatWindows,
} from "../waivers/dossier.js";
import { evaluateBreakout, type BreakoutDecision } from "../waivers/gate.js";
import { judgePair, type Verdict } from "../waivers/judge.js";
import { scheduledGames } from "../waivers/value.js";
import type { YahooClient } from "../yahoo/client.js";
import type { AvailablePlayer, PlayerStats } from "../yahoo/types.js";
import { addDropXml } from "../yahoo/xml.js";
import { loadTeam, rosterWithContext, statNameMap } from "./context.js";
import { runLineupJob } from "./lineup.js";

const SHORTLIST_SIZE = 6;
const OUT_STATUSES = new Set(["O", "OUT", "INJ", "IL", "IR", "SUSP", "NA"]);
/** In category leagues the value unit is a weighted z-sum, so the breakout bar is one std above the pool. */
const CATEGORY_NIGHT_BAR = 1;

function isOut(status: string | null): boolean {
  return Boolean(status && OUT_STATUSES.has(status.toUpperCase()));
}

function dedupe(players: AvailablePlayer[]): AvailablePlayer[] {
  const seen = new Set<string>();
  return players.filter((p) => {
    if (seen.has(p.playerKey)) return false;
    seen.add(p.playerKey);
    return true;
  });
}

/** A player the live watcher named, with what it saw. `dropName` is your player to drop when he is the one who left. */
export type LiveLead = { name: string; note: LiveNote; dropName?: string };

type Pool = { players: AvailablePlayer[]; live: Map<string, LiveNote>; drops: Map<string, string> };

async function freeAgentPool(yahoo: YahooClient, leagueKey: string, yesterday: string): Promise<Pool> {
  const [byRank, byLastNight] = await Promise.all([
    yahoo.availablePlayers(leagueKey, { sort: "AR", sortType: "lastmonth", count: 25 }),
    yahoo.availablePlayers(leagueKey, { sort: "PTS", sortType: "date", sortDate: yesterday, count: 25 }),
  ]);
  return { players: dedupe([...byLastNight, ...byRank]), live: new Map(), drops: new Map() };
}

/** Leads that are free agents in this league, matched by exact name. */
async function leadPool(yahoo: YahooClient, leagueKey: string, leads: LiveLead[]): Promise<Pool> {
  const pool: Pool = { players: [], live: new Map(), drops: new Map() };
  for (const lead of leads) {
    const found = await yahoo.availablePlayers(leagueKey, { search: lead.name, sortType: "season", count: 5 });
    const player = found.find((p) => normalizeName(p.name) === normalizeName(lead.name));
    if (!player || pool.live.has(player.playerKey)) continue;
    pool.players.push(player);
    pool.live.set(player.playerKey, lead.note);
    if (lead.dropName) pool.drops.set(player.playerKey, lead.dropName);
  }
  return pool;
}

function windowsFor(keys: string[], season: PlayerStats[], month: PlayerStats[], week: PlayerStats[]): Map<string, StatWindows> {
  const by = (rows: PlayerStats[]) => new Map(rows.map((r) => [r.playerKey, r]));
  const s = by(season);
  const m = by(month);
  const w = by(week);
  return new Map(keys.map((k) => [k, { season: s.get(k), lastMonth: m.get(k), lastWeek: w.get(k) }]));
}

function gateFor(ctx: DossierContext, dossier: PairDossier, add: AvailablePlayer, drop: LineupPlayer): BreakoutDecision {
  const last = dossier.add.recentGames[0];
  const priors = dossier.add.recentGames.slice(1).map((g) => g.value ?? 0);
  return evaluateBreakout({
    candidate: {
      playerKey: add.playerKey,
      name: add.name,
      lastGame: {
        fantasyPoints: last?.value ?? 0,
        minutes: last?.minutes ?? 0,
        started: add.isStarting === true || (last?.minutes ?? 0) >= 28,
      },
      recentFantasyPoints: priors,
      roleSupport: {
        teammateInjury: dossier.add.teammatesOut.length > 0,
        listedStarter: add.isStarting === true,
        repeatedProduction: priors.some((v) => v >= (last?.value ?? 0) * 0.7),
      },
      ownership: add.ownership,
    },
    drop: {
      playerKey: drop.playerKey,
      name: drop.name,
      locked: false,
      recentAverage: dossier.drop.projection.perGame,
      isRestNightOnly: !drop.hasGame && !drop.status,
      undroppable: drop.isUndroppable,
    },
    league: {
      addsRemaining: ctx.addsRemaining,
      usesFaab: ctx.settings.usesFaab,
      waiverType: ctx.settings.waiverType,
    },
    startableNightBar: ctx.isPoints ? undefined : CATEGORY_NIGHT_BAR,
  });
}

function evidenceFor(dossier: PairDossier, gate: BreakoutDecision, verdict: Verdict | null): Record<string, unknown> {
  return {
    verdict,
    gain: dossier.gain,
    budget: dossier.budget,
    gate: { action: gate.action, reason: gate.reason },
    add: {
      projection: dossier.add.projection,
      usableGames: dossier.add.usableGames,
      gamesThisWeek: dossier.add.gamesThisWeek,
      recentGames: dossier.add.recentGames,
      news: dossier.add.news,
      teammatesOut: dossier.add.teammatesOut,
    },
    drop: {
      projection: dossier.drop.projection,
      usableGames: dossier.drop.usableGames,
      gamesThisWeek: dossier.drop.gamesThisWeek,
    },
    league: dossier.league,
    live: dossier.live,
  };
}

/** With leads, only those players are judged, and nothing is claimed without you. */
export async function runWaiverScan(teamId: string, leads: LiveLead[] = []): Promise<Record<string, unknown>> {
  const { team, yahoo } = await loadTeam(teamId);
  const settings = await yahoo.leagueSettings(team.leagueKey);
  const date = isIsoDate(settings.editKey) ? settings.editKey : todayInNewYork();
  const yesterday = addDays(date, -1);
  const names = statNameMap(settings);

  const [roster, teamMeta, pool] = await Promise.all([
    rosterWithContext(yahoo, { teamKey: team.teamKey, leagueKey: team.leagueKey, date, settings }),
    yahoo.teamMeta(team.teamKey),
    leads.length ? leadPool(yahoo, team.leagueKey, leads) : freeAgentPool(yahoo, team.leagueKey, yesterday),
  ]);

  await ensureLocks(team.id, roster.map((p) => p.playerKey));
  const locks = await lockMap(team.id);

  const candidates = pool.players.filter((p) => !isOut(p.status));
  const dropPool = roster.filter((p) => !(locks.get(p.playerKey) ?? true) && !p.isUndroppable);
  const addsRemaining =
    settings.maxWeeklyAdds != null && teamMeta.addsUsed != null
      ? Math.max(0, settings.maxWeeklyAdds - teamMeta.addsUsed)
      : null;

  const keys = [...roster, ...candidates].map((p) => p.playerKey);
  const [season, month, week] = await Promise.all([
    yahoo.playerStats(team.leagueKey, keys, { type: "season" }, names),
    yahoo.playerStats(team.leagueKey, keys, { type: "lastmonth" }, names),
    yahoo.playerStats(team.leagueKey, keys, { type: "lastweek" }, names),
  ]);
  const ctx = await buildContext({
    settings,
    date,
    roster,
    windows: windowsFor(keys, season, month, week),
    addsRemaining,
  });

  const finish = async (extra: Record<string, unknown>) => {
    await db.update(teams).set({ lastWaiverRunAt: new Date() }).where(eq(teams.id, team.id));
    return { date, candidates: candidates.length, ...extra };
  };

  if (!dropPool.length) {
    log.info("waiver scan: no unlocked drop candidates", { teamId });
    return finish({ reason: "No unlocked drop candidate" });
  }

  const drop = [...dropPool].sort(
    (a, b) => (ctx.quickValue(a.playerKey) ?? a.recentPoints) - (ctx.quickValue(b.playerKey) ?? b.recentPoints),
  )[0]!;
  const dropScore = (ctx.quickValue(drop.playerKey) ?? 0) * scheduledGames(normalizeAbbr(drop.editorialTeamAbbr), ctx.days);

  const shortlist = candidates
    .map((c) => ({
      player: c,
      score: (ctx.quickValue(c.playerKey) ?? 0) * scheduledGames(normalizeAbbr(c.editorialTeamAbbr), ctx.days) - dropScore,
    }))
    .filter((c) => c.score > 0 || pool.live.has(c.player.playerKey))
    .sort((a, b) => b.score - a.score)
    .slice(0, SHORTLIST_SIZE);

  let model = null;
  try {
    model = waiverModel();
  } catch (error) {
    log.warn("llm judge disabled", { error: String(error) });
  }

  const counts = { auto: 0, inbox: 0, watch: 0, pass: 0 };
  let autoDone = false;

  for (const { player } of shortlist) {
    const live = pool.live.get(player.playerKey) ?? null;
    const namedDrop = pool.drops.get(player.playerKey);
    const pairDrop =
      (namedDrop && dropPool.find((p) => normalizeName(p.name) === normalizeName(namedDrop))) || drop;
    const dossier = await buildPairDossier(ctx, player, pairDrop, live);
    const gate = gateFor(ctx, dossier, player, pairDrop);
    const verdict = model
      ? await judgePair(dossier, model).catch((error) => {
          log.warn("llm judge failed", { player: player.name, error: String(error) });
          return null;
        })
      : null;

    let decision: Decision = decide({ gate, budget: dossier.budget, verdict });
    if (decision.action === "auto" && live) {
      decision = { action: "inbox", reason: `${decision.reason} (live finds wait for your approval)` };
    }
    if (decision.action === "auto" && autoDone) {
      decision = { action: "inbox", reason: `${decision.reason} (one auto claim per run)` };
    }

    const payload = {
      addPlayerKey: player.playerKey,
      addPlayerName: player.name,
      dropPlayerKey: pairDrop.playerKey,
      dropPlayerName: pairDrop.name,
      claim: player.ownership === "waiver" ? "waiver" : "fa",
    };
    const evidence = evidenceFor(dossier, gate, verdict);
    let proposalId: string | null = null;

    if (decision.action === "auto") {
      try {
        await yahoo.postTransaction(
          team.leagueKey,
          addDropXml({ teamKey: team.teamKey, addPlayerKey: player.playerKey, dropPlayerKey: drop.playerKey }),
        );
        proposalId = await insertProposal(team.id, "auto_executed", payload, decision.reason, evidence);
        await audit({ teamId: team.id, userId: team.userId, action: "waiver.auto_add_drop", detail: payload });
        autoDone = true;
      } catch (error) {
        proposalId = await insertProposal(
          team.id,
          "failed",
          payload,
          `${decision.reason} Yahoo rejected the auto claim: ${String(error)}`,
          evidence,
        );
        decision = { action: "pass", reason: `Yahoo rejected: ${String(error)}` };
      }
    } else if (decision.action === "inbox") {
      const pending = await upsertPendingProposal(team.id, payload, decision.reason, evidence);
      proposalId = pending.id;
      if (pending.created) {
        await notify({
          title: `Add ${player.name}, drop ${pairDrop.name}`,
          body: [live?.context, live?.finding, decision.reason].filter(Boolean).join("\n"),
          link: env.publicClientUrl,
          priority: live ? "urgent" : "default",
        });
      }
    }

    counts[decision.action] += 1;
    await db.insert(waiverDecisions).values({
      teamId: team.id,
      addPlayerKey: player.playerKey,
      addName: player.name,
      dropPlayerKey: drop.playerKey,
      dropName: drop.name,
      action: decision.action,
      reason: decision.reason,
      dossier: dossier as unknown as Record<string, unknown>,
      verdict: verdict as Record<string, unknown> | null,
      proposalId,
    });
  }

  if (autoDone) await runLineupJob(team.id);
  return finish({ shortlisted: shortlist.length, drop: drop.name, ...counts });
}

async function insertProposal(
  teamId: string,
  status: "auto_executed" | "failed",
  payload: Record<string, unknown>,
  rationale: string,
  evidence: Record<string, unknown>,
): Promise<string | null> {
  const rows = await db
    .insert(proposals)
    .values({ teamId, kind: "add_drop", status, payload, rationale, evidence, resolvedAt: new Date() })
    .returning({ id: proposals.id });
  return rows[0]?.id ?? null;
}

async function upsertPendingProposal(
  teamId: string,
  payload: Record<string, unknown>,
  rationale: string,
  evidence: Record<string, unknown>,
): Promise<{ id: string | null; created: boolean }> {
  const pending = await db
    .select({ id: proposals.id, payload: proposals.payload })
    .from(proposals)
    .where(and(eq(proposals.teamId, teamId), eq(proposals.status, "pending"), eq(proposals.kind, "add_drop")));
  const existing = pending.find((row) => row.payload.addPlayerKey === payload.addPlayerKey);
  if (existing) {
    await db.update(proposals).set({ payload, rationale, evidence }).where(eq(proposals.id, existing.id));
    return { id: existing.id, created: false };
  }
  const rows = await db
    .insert(proposals)
    .values({ teamId, kind: "add_drop", status: "pending", payload, rationale, evidence })
    .returning({ id: proposals.id });
  return { id: rows[0]?.id ?? null, created: true };
}
