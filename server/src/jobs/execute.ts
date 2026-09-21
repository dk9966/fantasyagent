import { eq } from "drizzle-orm";
import { audit } from "../audit.js";
import { db } from "../db/index.js";
import { proposals } from "../db/schema.js";
import { addDropXml, tradeXml } from "../yahoo/xml.js";
import { loadTeam } from "./context.js";
import { runLineupJob } from "./lineup.js";

export async function executeProposalJob(teamId: string, proposalId: string): Promise<void> {
  if (!proposalId) throw new Error("Missing proposal id");
  const proposal = await db
    .select()
    .from(proposals)
    .where(eq(proposals.id, proposalId))
    .then((rows) => rows[0]);
  if (!proposal || proposal.teamId !== teamId) throw new Error("Proposal not found");
  if (proposal.status !== "approved") return;

  const { team, yahoo } = await loadTeam(teamId);
  const payload = proposal.payload as Record<string, unknown>;

  try {
    if (proposal.kind === "add_drop") {
      const addPlayerKey = String(payload.addPlayerKey || "");
      const dropPlayerKey = String(payload.dropPlayerKey || "");
      if (!addPlayerKey || !dropPlayerKey) throw new Error("Add/drop is missing a player");
      await yahoo.postTransaction(
        team.leagueKey,
        addDropXml({
          teamKey: team.teamKey,
          addPlayerKey,
          dropPlayerKey,
          faabBid: typeof payload.faabBid === "number" ? payload.faabBid : undefined,
        }),
      );
      await runLineupJob(teamId);
    } else if (proposal.kind === "trade") {
      const send = (payload.send as Array<{ playerKey: string }>) || [];
      const receive = (payload.receive as Array<{ playerKey: string }>) || [];
      await yahoo.postTransaction(
        team.leagueKey,
        tradeXml({
          traderTeamKey: team.teamKey,
          tradeeTeamKey: String(payload.counterpartyTeamKey || ""),
          note: String(payload.note || proposal.rationale).slice(0, 200),
          send: send.map((p) => p.playerKey),
          receive: receive.map((p) => p.playerKey),
        }),
      );
    } else {
      throw new Error(`Cannot execute ${proposal.kind}`);
    }
    await db
      .update(proposals)
      .set({ status: "executed", resolvedAt: new Date() })
      .where(eq(proposals.id, proposal.id));
    await audit({
      teamId,
      userId: team.userId,
      action: `${proposal.kind}.executed`,
      detail: payload,
    });
  } catch (error) {
    await db
      .update(proposals)
      .set({ status: "failed", resolvedAt: new Date() })
      .where(eq(proposals.id, proposal.id));
    await audit({
      teamId,
      userId: team.userId,
      action: `${proposal.kind}.failed`,
      detail: { payload, error: String(error) },
    });
    throw error;
  }
}
