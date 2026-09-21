import { normalizeName } from "../nba/espn.js";
import { normalizeAbbr } from "../nba/schedule.js";

export type IndexedPlayer = { key: string; name: string; team: string };

/**
 * Name-to-player lookup shared by projections and intel. Exact normalized
 * name first; a team hint breaks ties; a unique last name is the last resort
 * so "Giannis" in a headline still lands.
 */
export class PlayerIndex<T extends IndexedPlayer> {
  private readonly byName = new Map<string, T[]>();
  private readonly byLast = new Map<string, T[]>();

  constructor(players: T[]) {
    for (const player of players) {
      const full = normalizeName(player.name);
      if (!full) continue;
      this.push(this.byName, full, player);
      const last = full.split(" ").at(-1);
      if (last && last.length >= 3) this.push(this.byLast, last, player);
    }
  }

  private push(map: Map<string, T[]>, key: string, player: T): void {
    const list = map.get(key) ?? [];
    list.push(player);
    map.set(key, list);
  }

  find(name: string, team?: string | null): T | null {
    const wanted = normalizeName(name);
    if (!wanted) return null;
    const hint = team ? normalizeAbbr(team) : null;
    const pick = (list: T[] | undefined): T | null => {
      if (!list?.length) return null;
      if (list.length === 1) return list[0]!;
      const onTeam = hint ? list.filter((p) => normalizeAbbr(p.team) === hint) : [];
      return onTeam.length === 1 ? onTeam[0]! : null;
    };
    return pick(this.byName.get(wanted)) ?? (wanted.includes(" ") ? null : pick(this.byLast.get(wanted)));
  }

  /** Every indexed player whose full name appears in `text`. */
  mentioned(text: string): T[] {
    const haystack = ` ${normalizeName(text)} `;
    const out: T[] = [];
    for (const [name, list] of this.byName) {
      if (list.length === 1 && haystack.includes(` ${name} `)) out.push(list[0]!);
    }
    return out;
  }
}
