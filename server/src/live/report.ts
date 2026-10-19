import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LiveGame, LivePlayer, LiveSide } from "../nba/espn.js";
import { findOnBoard, type LeagueBoard } from "./board.js";

/**
 * One markdown file per finished game, under server/data/games/YYYY-MM-DD/.
 * Written from the final box score, so every game gets a file without a model call.
 */
export const GAMES_DIR = fileURLToPath(new URL("../../data/games/", import.meta.url));

/** A starter under this many minutes did not finish the night. */
const SHORT_START = 24;
/** Bench minutes that belong in the writeup. A normal sixth man stays in the table. */
const HEAVY_BENCH = 28;
/** Wire players below this are end-of-bench noise. */
const WIRE_MINUTES = 18;

const COLUMNS = ["Player", "MIN", "PTS", "REB", "AST", "STL", "BLK", "3PM", "FG", "FT", "TO"] as const;

export type GameReport = {
  date: string;
  game: LiveGame;
  players: LivePlayer[];
  /** Sentences about your roster and the wire in this game. */
  league: string[];
  /** What the live lookup already concluded, one sentence each. */
  notes: string[];
};

export function reportPath(date: string, game: LiveGame, dir = GAMES_DIR): string {
  const away = game.away.abbr || "away";
  const home = game.home.abbr || "home";
  return path.join(dir, date, `${away}-at-${home}.md`);
}

export function reportExists(date: string, game: LiveGame, dir = GAMES_DIR): boolean {
  return existsSync(reportPath(date, game, dir));
}

/** Writes the file once. A second call for the same matchup and date does nothing. */
export function saveGameReport(report: GameReport, dir = GAMES_DIR): boolean {
  const file = reportPath(report.date, report.game, dir);
  if (existsSync(file)) return false;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, renderGameReport(report));
  return true;
}

export function renderGameReport(report: GameReport): string {
  const { game } = report;
  const status = game.detail || "Final";
  const blocks = [
    `# ${game.away.name} at ${game.home.name}`,
    `${longDate(report.date)}. ${status}. ${game.away.name} ${game.away.score}, ${game.home.name} ${game.home.score}.`,
  ];
  if (report.players.length) blocks.push(stoodOutBlock(report.players));
  const league = bulletBlock("Your league", report.league);
  if (league) blocks.push(league);
  const found = bulletBlock("What the watcher found", report.notes);
  if (found) blocks.push(found);
  if (report.players.length) {
    const used = new Set([game.away.abbr, game.home.abbr]);
    blocks.push(teamBlock(game.away, report.players.filter((p) => p.team === game.away.abbr)));
    blocks.push(teamBlock(game.home, report.players.filter((p) => p.team === game.home.abbr)));
    const rest = report.players.filter((p) => !used.has(p.team));
    if (rest.length) blocks.push(teamBlock({ abbr: "", name: "Other", score: 0 }, rest));
  } else {
    blocks.push("ESPN had no box score for this game.");
  }
  blocks.push(`Game ${game.id}.`);
  return `${blocks.join("\n\n")}\n`;
}

/** Your players, and wire players who got real minutes. Opponents stay in the box. */
export function leagueNotes(players: LivePlayer[], boards: { teamName: string; board: LeagueBoard }[]): string[] {
  const many = boards.length > 1;
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const player of players) {
    for (const entry of boards) {
      const where = findOnBoard(entry.board, player.name, player.team);
      if (!where || where.slot === "opponent") continue;
      const mine = where.slot === "mine";
      if (!mine && (player.didNotPlay || player.minutes < WIRE_MINUTES)) continue;
      const whose = mine ? (many ? `your ${entry.teamName} roster` : "your roster") : "the wire";
      const what = player.didNotPlay
        ? `did not play${player.reason ? ` (${player.reason.toLowerCase()})` : ""}`
        : `played ${Math.round(player.minutes)} minutes`;
      const line = `${where.name} is on ${whose} and ${what}.`;
      if (seen.has(line)) continue;
      seen.add(line);
      lines.push(line);
    }
  }
  return lines;
}

function stoodOutBlock(players: LivePlayer[]): string {
  const lines = stoodOut(players);
  if (!lines.length) return ["## What stood out", "No starter left early, and no bench player took on a starter's minutes."].join("\n\n");
  return bulletBlock("What stood out", lines) ?? "";
}

export function stoodOut(players: LivePlayer[]): string[] {
  const lines: string[] = [];
  for (const player of players) {
    if (player.ejected) {
      lines.push(`${player.name} (${player.team}) was ejected after ${Math.round(player.minutes)} minutes.`);
      continue;
    }
    if (player.didNotPlay) {
      if (player.reason && !/coach/i.test(player.reason)) {
        lines.push(`${player.name} (${player.team}) did not play (${player.reason.toLowerCase()}).`);
      }
      continue;
    }
    if (player.starter && player.minutes > 0 && player.minutes < SHORT_START) {
      lines.push(`${player.name} (${player.team}) started and played ${Math.round(player.minutes)} minutes.`);
    } else if (!player.starter && player.minutes >= HEAVY_BENCH) {
      lines.push(`${player.name} (${player.team}) came off the bench for ${Math.round(player.minutes)} minutes.`);
    }
  }
  return lines;
}

function bulletBlock(title: string, lines: string[]): string | null {
  if (!lines.length) return null;
  return [`## ${title}`, lines.map((line) => `- ${line}`).join("\n")].join("\n\n");
}

function teamBlock(side: LiveSide, players: LivePlayer[]): string {
  const played = players.filter((p) => !p.didNotPlay).sort((a, b) => Number(b.starter) - Number(a.starter) || b.minutes - a.minutes);
  const table = played.length ? statTable(played) : "No one logged minutes.";
  const sitting = didNotPlayLine(players);
  return [`## ${side.name}`, table, sitting].filter(Boolean).join("\n\n");
}

function didNotPlayLine(players: LivePlayer[]): string | null {
  const sitting = players.filter((p) => p.didNotPlay);
  if (!sitting.length) return null;
  const names = sitting.map((p) => (p.reason ? `${p.name} (${p.reason.toLowerCase()})` : p.name));
  return `Did not play: ${names.join(", ")}.`;
}

function statTable(players: LivePlayer[]): string {
  const header = `| ${COLUMNS.join(" | ")} |`;
  const rule = `| ${COLUMNS.map(() => "---").join(" | ")} |`;
  const rows = players.map((player) => {
    const cells = [
      player.name.replaceAll("|", "/"),
      String(Math.round(player.minutes)),
      num(player.stats, "PTS"),
      num(player.stats, "REB"),
      num(player.stats, "AST"),
      num(player.stats, "STL"),
      num(player.stats, "BLK"),
      num(player.stats, "3PM"),
      shot(player.stats, "FGM", "FGA"),
      shot(player.stats, "FTM", "FTA"),
      num(player.stats, "TO"),
    ];
    return `| ${cells.join(" | ")} |`;
  });
  return [header, rule, ...rows].join("\n");
}

function num(stats: Record<string, number>, key: string): string {
  const value = stats[key];
  return value == null ? "" : String(value);
}

function shot(stats: Record<string, number>, made: string, att: string): string {
  if (!(made in stats) && !(att in stats)) return "";
  return `${stats[made] ?? 0}-${stats[att] ?? 0}`;
}

function longDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}
