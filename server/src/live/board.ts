import { normalizeName } from "../nba/espn.js";
import { normalizeAbbr } from "../nba/schedule.js";
import type { LiveEvent, LiveEventKind } from "./triggers.js";

/**
 * Who in this fantasy league owns each NBA player. Rosters cover every team.
 * The wire is every free agent. When that list is missing, anyone not on a
 * roster is treated as free: this league has no waivers.
 */

export type Slot = "mine" | "opponent" | "wire";

export type BoardPlayer = {
  name: string;
  nbaTeam: string;
  slot: Slot;
  /** Fantasy team name. Null on the wire. */
  fantasyTeam: string | null;
};

export type LeagueBoard = Map<string, BoardPlayer[]>;

const SLOT_RANK: Record<Slot, number> = { mine: 0, opponent: 1, wire: 2 };

export function buildBoard(input: {
  rosters: { fantasyTeam: string; mine: boolean; players: { name: string; nbaTeam: string }[] }[];
  wire: { name: string; nbaTeam: string }[];
}): LeagueBoard {
  const board: LeagueBoard = new Map();
  for (const roster of input.rosters) {
    for (const player of roster.players) {
      place(board, {
        name: player.name,
        nbaTeam: player.nbaTeam,
        slot: roster.mine ? "mine" : "opponent",
        fantasyTeam: roster.fantasyTeam,
      });
    }
  }
  for (const player of input.wire) {
    place(board, { name: player.name, nbaTeam: player.nbaTeam, slot: "wire", fantasyTeam: null });
  }
  return board;
}

function place(board: LeagueBoard, player: BoardPlayer): void {
  const key = normalizeName(player.name);
  if (!key) return;
  const list = board.get(key) ?? [];
  const team = normalizeAbbr(player.nbaTeam);
  const at = list.findIndex((p) => normalizeAbbr(p.nbaTeam) === team);
  if (at < 0) {
    list.push(player);
    board.set(key, list);
    return;
  }
  if (SLOT_RANK[player.slot] < SLOT_RANK[list[at]!.slot]) list[at] = player;
}

export function findOnBoard(board: LeagueBoard, name: string, nbaTeam: string): BoardPlayer | null {
  const list = board.get(normalizeName(name));
  if (!list?.length) return null;
  const team = normalizeAbbr(nbaTeam);
  return list.find((p) => normalizeAbbr(p.nbaTeam) === team) ?? (list.length === 1 ? list[0]! : null);
}

/** Your injuries first, then opponents', then wire pickups. Opponent hot streaks go last. */
function eventRank(slot: Slot, kind: LiveEventKind): number {
  if (slot === "mine" && kind !== "surge") return 0;
  if (slot === "opponent" && kind !== "surge") return 1;
  if (slot === "wire" && kind === "surge") return 2;
  if (slot === "wire") return 3;
  if (slot === "mine") return 4;
  return 5;
}

export function bestRank(event: LiveEvent, boards: LeagueBoard[], openWire = false): number | null {
  let best: number | null = null;
  for (const board of boards) {
    const where = findOnBoard(board, event.player.name, event.player.team);
    const rank = where ? eventRank(where.slot, event.kind) : openWire ? eventRank("wire", event.kind) : null;
    if (rank == null) continue;
    if (best == null || rank < best) best = rank;
  }
  return best;
}

/** Events about someone this league rosters or can add, most urgent first. */
export function scopeEvents(events: LiveEvent[], boards: LeagueBoard[], openWire = false): LiveEvent[] {
  return events
    .filter((event) => bestRank(event, boards, openWire) != null)
    .sort((a, b) => bestRank(a, boards, openWire)! - bestRank(b, boards, openWire)!);
}

export type WireAdd = {
  /** Yahoo's spelling, so the add search matches. */
  name: string;
  /** Your player, when he is the one who left and can be the drop. */
  dropName: string | null;
  context: string;
};

function owns(player: BoardPlayer): string {
  if (player.slot === "mine") return "your roster";
  if (player.slot === "opponent") return player.fantasyTeam ?? "an opponent";
  return "the wire";
}

/**
 * Free agents worth adding off this moment. Rostered players are never adds.
 * A surge of a wire player includes him; an exit or scratch includes the
 * teammates Grok says will absorb the minutes, when they are on the wire.
 */
function freeAgent(name: string, nbaTeam: string): BoardPlayer {
  return { name, nbaTeam, slot: "wire", fantasyTeam: null };
}

export function wireAdds(
  event: LiveEvent,
  beneficiaries: string[],
  board: LeagueBoard,
  openWire = false,
): WireAdd[] {
  const who = findOnBoard(board, event.player.name, event.player.team) ?? (openWire ? freeAgent(event.player.name, event.player.team) : null);
  if (!who) return [];
  const names = event.kind === "surge" ? [event.player.name, ...beneficiaries] : beneficiaries;
  const dropName = who.slot === "mine" && event.kind !== "surge" ? who.name : null;
  const out: WireAdd[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const placed = findOnBoard(board, name, event.player.team) ?? (openWire ? freeAgent(name, event.player.team) : null);
    if (!placed || placed.slot !== "wire" || seen.has(placed.name)) continue;
    seen.add(placed.name);
    const same = placed.name === who.name;
    const context = same
      ? `${who.name} is on the wire.`
      : dropName
        ? `${who.name} is on your roster. ${placed.name} is on the wire and is the one to add if you drop him.`
        : `${who.name} is on ${owns(who)}. ${placed.name} is on the wire.`;
    out.push({ name: placed.name, dropName, context });
  }
  return out;
}
