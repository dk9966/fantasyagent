import { createHash } from "node:crypto";
import type { InjuryReport } from "../nba/espn.js";
import { findOnBoard, type BoardPlayer, type LeagueBoard } from "./board.js";

/** Out and doubtful change who plays. Questionable is stored, not pushed. */
const ALERT_STATUS = /out|doubtful/i;

export type InjuryHit = { report: InjuryReport; player: BoardPlayer };

export function injuryKey(report: InjuryReport): string {
  return createHash("sha1")
    .update([report.name, report.status, report.comment, report.returnDate ?? ""].join("|"))
    .digest("hex");
}

export function injuryText(hit: InjuryHit): string {
  const where = hit.player.slot === "mine" ? "your roster" : (hit.player.fantasyTeam ?? "an opponent");
  const comment = hit.report.comment ? ` ${hit.report.comment}` : "";
  return `${hit.player.name} (${where}) is ${hit.report.status}.${comment}`;
}

/** Injuries that name someone on a roster or the wire. */
export function injuriesOnBoard(reports: InjuryReport[], board: LeagueBoard): InjuryHit[] {
  const hits: InjuryHit[] = [];
  for (const report of reports) {
    const player = findOnBoard(board, report.name, "");
    if (player) hits.push({ report, player });
  }
  return hits;
}

/** Roster injuries worth a phone alert. A wire player being out is not one. */
export function alertInjuries(hits: InjuryHit[]): InjuryHit[] {
  return hits.filter((hit) => hit.player.slot !== "wire" && ALERT_STATUS.test(hit.report.status));
}
