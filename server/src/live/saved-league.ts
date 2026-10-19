import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBoard, type LeagueBoard } from "./board.js";

/** A copy of the league page. Rosters only; anyone else is a free agent. */
export type SavedLeague = {
  leagueName: string;
  capturedAt: string;
  mine: string;
  teams: { name: string; players: { name: string; nbaTeam: string }[] }[];
};

export function boardFromSaved(league: SavedLeague): LeagueBoard {
  return buildBoard({
    rosters: league.teams.map((team) => ({
      fantasyTeam: team.name,
      mine: team.name === league.mine,
      players: team.players,
    })),
    wire: [],
  });
}

export function readSavedLeague(): SavedLeague | null {
  const file = savedLeaguePath();
  if (!file) return null;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as SavedLeague;
  if (!parsed.mine || !Array.isArray(parsed.teams) || !parsed.teams.length) return null;
  return parsed;
}

function savedLeaguePath(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), "rosters/league.json"),
    path.resolve(here, "../../rosters/league.json"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}
