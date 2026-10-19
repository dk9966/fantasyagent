function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function flattenYahoo(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) {
    const out: Record<string, unknown> = {};
    for (const item of value) {
      if (Array.isArray(item)) {
        Object.assign(out, flattenYahoo(item));
      } else if (isRecord(item)) {
        const keys = Object.keys(item);
        if (keys.length === 1 && keys[0]) {
          out[keys[0]] = item[keys[0]];
        } else {
          Object.assign(out, item);
        }
      }
    }
    return out;
  }
  if (isRecord(value)) return { ...value };
  return {};
}

export function collectionItems(node: unknown): unknown[] {
  if (!node) return [];
  if (Array.isArray(node)) return node;
  if (!isRecord(node)) return [];
  const count = Number(node.count ?? 0);
  const items: unknown[] = [];
  if (count > 0) {
    for (let i = 0; i < count; i += 1) {
      const item = node[String(i)];
      if (item !== undefined) items.push(item);
    }
    if (items.length) return items;
  }
  return Object.entries(node)
    .filter(([key]) => /^\d+$/.test(key))
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, value]) => value);
}

/** GUID from `users;use_login=1`. Yahoo no longer puts it on the OAuth token. */
export function parseLoginGuid(json: unknown): string {
  const content = isRecord(json) ? json.fantasy_content : json;
  const users = isRecord(content) ? content.users : undefined;
  const first = collectionItems(users)[0];
  const user = flattenYahoo(unwrapNamed(first, "user"));
  return text(user.guid);
}

export function text(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (isRecord(value) && value.full != null) return text(value.full);
  return "";
}

export function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function unwrapNamed(node: unknown, name: string): unknown {
  if (Array.isArray(node)) {
    for (const item of node) {
      if (isRecord(item) && name in item) return item[name];
    }
  }
  if (isRecord(node) && name in node) return node[name];
  return node;
}

export function playerName(node: unknown): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (isRecord(node)) {
    if (node.full) return text(node.full);
    const first = text(node.first);
    const last = text(node.last);
    return [first, last].filter(Boolean).join(" ");
  }
  return "";
}

function stringList(value: unknown): string[] {
  if (!value) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (typeof item === "string") return [item];
      if (isRecord(item) && item.position != null) return [text(item.position)];
      return [];
    });
  }
  if (isRecord(value)) {
    if (value.position != null) return [text(value.position)];
    return collectionItems(value).flatMap((item) => stringList(item));
  }
  return [];
}

export function parsePlayer(node: unknown): {
  playerKey: string;
  name: string;
  editorialTeamAbbr: string;
  eligiblePositions: string[];
  selectedPosition: string;
  status: string | null;
  statusFull: string | null;
  isEditable: boolean;
  isStarting: boolean | null;
  isUndroppable: boolean;
  percentOwned: number | null;
  hasRecentNotes: boolean;
  ownership: "fa" | "waiver" | "unknown";
} {
  const raw = flattenYahoo(unwrapNamed(node, "player"));
  const selected = flattenYahoo(raw.selected_position);
  const starting = flattenYahoo(raw.starting_status);
  const ownership = flattenYahoo(raw.ownership);
  const percent = flattenYahoo(raw.percent_owned);
  const ownershipType = text(ownership.ownership_type).toLowerCase();
  let ownershipFlag: "fa" | "waiver" | "unknown" = "unknown";
  if (ownershipType === "freeagents" || ownershipType === "freeagent" || ownershipType === "fa") {
    ownershipFlag = "fa";
  } else if (ownershipType.includes("waiver")) {
    ownershipFlag = "waiver";
  }

  const eligible = stringList(raw.eligible_positions);
  const selectedPosition = text(selected.position) || text(raw.display_position);

  return {
    playerKey: text(raw.player_key),
    name: playerName(raw.name),
    editorialTeamAbbr: text(raw.editorial_team_abbr),
    eligiblePositions: eligible.length ? eligible : stringList(raw.display_position).flatMap((p) => p.split(",")),
    selectedPosition,
    status: text(raw.status) || null,
    statusFull: text(raw.status_full) || null,
    isEditable: text(raw.is_editable) !== "0",
    isStarting: starting.is_starting == null ? null : text(starting.is_starting) === "1",
    isUndroppable: text(raw.is_undroppable) === "1",
    percentOwned: num(percent.value ?? percent.percent),
    hasRecentNotes: text(raw.has_recent_player_notes) === "1",
    ownership: ownershipFlag,
  };
}

export function parseRoster(json: unknown): {
  teamKey: string;
  date: string | null;
  players: ReturnType<typeof parsePlayer>[];
} {
  const content = isRecord(json) ? json.fantasy_content : json;
  const teamNode = unwrapNamed(content, "team");
  const team = flattenYahoo(teamNode);
  const roster = flattenYahoo(team.roster);
  const coverage = flattenYahoo(roster);
  const playersNode = roster.players ?? unwrapNamed(teamNode, "players");
  const players = collectionItems(playersNode).map((item) => parsePlayer(item));
  return {
    teamKey: text(team.team_key),
    date: text(coverage.date) || null,
    players,
  };
}

export function parseNbaTeams(json: unknown): Array<{
  teamKey: string;
  leagueKey: string;
  name: string;
  leagueName: string;
  season: string;
  gameCode: string;
}> {
  const content = isRecord(json) ? json.fantasy_content : json;
  const users = collectionItems(isRecord(content) ? content.users : content);
  const results: Array<{
    teamKey: string;
    leagueKey: string;
    name: string;
    leagueName: string;
    season: string;
    gameCode: string;
  }> = [];

  for (const userNode of users) {
    const user = unwrapNamed(userNode, "user");
    const games = collectionItems(isRecord(flattenYahoo(user)) ? flattenYahoo(user).games : unwrapNamed(user, "games"));
    for (const gameNode of games) {
      const gameWrap = unwrapNamed(gameNode, "game");
      const gameArr = Array.isArray(gameWrap) ? gameWrap : [gameWrap];
      const gameMeta = flattenYahoo(gameArr[0]);
      if (text(gameMeta.code) !== "nba") continue;
      const rest = gameArr.slice(1);
      const resultsForGame: typeof results = [];
      const leagueNameByKey = new Map<string, string>();

      const seen = new Set<string>();
      const takeTeam = (teamItem: unknown, leagueNameHint?: string) => {
        const team = flattenYahoo(unwrapNamed(teamItem, "team"));
        const teamKey = text(team.team_key);
        if (!teamKey || seen.has(teamKey)) return;
        seen.add(teamKey);
        const leagueKey = teamKey.replace(/\.t\.\d+$/, "");
        resultsForGame.push({
          teamKey,
          leagueKey,
          name: text(team.name),
          leagueName: leagueNameHint || leagueNameByKey.get(leagueKey) || text(team.name),
          season: text(gameMeta.season),
          gameCode: "nba",
        });
      };

      const walk = (node: unknown) => {
        const flat = flattenYahoo(node);
        if (flat.leagues) {
          for (const leagueItem of collectionItems(flat.leagues)) {
            const leagueWrap = unwrapNamed(leagueItem, "league");
            const leagueArr = Array.isArray(leagueWrap) ? leagueWrap : [leagueWrap];
            const leagueMeta = flattenYahoo(leagueArr[0]);
            const leagueKey = text(leagueMeta.league_key);
            const leagueName = text(leagueMeta.name);
            if (leagueKey) leagueNameByKey.set(leagueKey, leagueName);
            for (const piece of leagueArr.slice(1)) {
              const pieceFlat = flattenYahoo(piece);
              if (pieceFlat.teams) {
                for (const teamItem of collectionItems(pieceFlat.teams)) {
                  takeTeam(teamItem, leagueName);
                }
              }
            }
            const nested = flattenYahoo(leagueWrap);
            if (nested.teams) {
              for (const teamItem of collectionItems(nested.teams)) takeTeam(teamItem, leagueName);
            }
          }
        }
        if (flat.teams) {
          for (const teamItem of collectionItems(flat.teams)) takeTeam(teamItem);
        }
      };

      for (const piece of rest) walk(piece);
      for (const row of resultsForGame) {
        if (!row.leagueName || row.leagueName === row.name) {
          row.leagueName = leagueNameByKey.get(row.leagueKey) || row.leagueName;
        }
        results.push(row);
      }
    }
  }
  return results;
}

export function parseLeagueSettings(json: unknown): {
  leagueKey: string;
  name: string;
  editKey: string;
  scoringType: string;
  usesFaab: boolean;
  waiverType: string;
  rosterPositions: { position: string; count: number }[];
  maxWeeklyAdds: number | null;
  statCategories: { statId: string; name: string; displayName: string }[];
  statModifiers: Record<string, number>;
  tradeEndDate: string | null;
  endDate: string | null;
  numTeams: number | null;
  draftStatus: string;
  draftType: string;
  isAuctionDraft: boolean;
  draftTime: Date | null;
  draftPickSeconds: number | null;
} {
  const content = isRecord(json) ? json.fantasy_content : json;
  const league = flattenYahoo(unwrapNamed(content, "league"));
  const settings = flattenYahoo(league.settings);
  const draftEpoch = num(settings.draft_time);
  const positions = collectionItems(settings.roster_positions).map((item) => {
    const pos = flattenYahoo(unwrapNamed(item, "roster_position"));
    return { position: text(pos.position), count: num(pos.count) ?? 1 };
  });
  const statsRoot = flattenYahoo(settings.stat_categories);
  const stats = collectionItems(statsRoot.stats).map((item) => {
    const stat = flattenYahoo(unwrapNamed(item, "stat"));
    return {
      statId: text(stat.stat_id),
      name: text(stat.name),
      displayName: text(stat.display_name) || text(stat.name),
    };
  });
  const nameById = new Map(stats.map((s) => [s.statId, s.displayName]));
  const modifiersRoot = flattenYahoo(settings.stat_modifiers);
  const statModifiers: Record<string, number> = {};
  for (const item of collectionItems(modifiersRoot.stats)) {
    const stat = flattenYahoo(unwrapNamed(item, "stat"));
    const name = nameById.get(text(stat.stat_id));
    const value = num(stat.value);
    if (name && value != null) statModifiers[name] = value;
  }
  return {
    leagueKey: text(league.league_key),
    name: text(league.name),
    editKey: text(league.edit_key),
    scoringType: text(league.scoring_type || settings.scoring_type),
    usesFaab: text(settings.uses_faab) === "1",
    waiverType: text(settings.waiver_type) || "R",
    rosterPositions: positions,
    maxWeeklyAdds: num(settings.max_weekly_adds ?? settings.max_adds),
    statCategories: stats,
    statModifiers,
    tradeEndDate: text(settings.trade_end_date) || null,
    endDate: text(league.end_date) || null,
    numTeams: num(league.num_teams),
    draftStatus: text(league.draft_status) || "postdraft",
    draftType: text(settings.draft_type) || "live",
    isAuctionDraft: text(settings.is_auction_draft) === "1",
    draftTime: draftEpoch ? new Date(draftEpoch * 1000) : null,
    draftPickSeconds: num(settings.draft_pick_time),
  };
}

export function parseDraftResults(json: unknown): {
  leagueKey: string;
  draftStatus: string;
  picks: Array<{ pick: number; round: number; teamKey: string; playerKey: string; cost: number | null }>;
} {
  const content = isRecord(json) ? json.fantasy_content : json;
  const league = flattenYahoo(unwrapNamed(content, "league"));
  const picks = collectionItems(league.draft_results)
    .map((item) => {
      const result = flattenYahoo(unwrapNamed(item, "draft_result"));
      return {
        pick: num(result.pick) ?? 0,
        round: num(result.round) ?? 0,
        teamKey: text(result.team_key),
        playerKey: text(result.player_key),
        cost: num(result.cost),
      };
    })
    .filter((p) => p.pick > 0 && p.playerKey)
    .sort((a, b) => a.pick - b.pick);
  return {
    leagueKey: text(league.league_key),
    draftStatus: text(league.draft_status) || "",
    picks,
  };
}

export function parseDraftPool(json: unknown): Array<{
  playerKey: string;
  name: string;
  editorialTeamAbbr: string;
  eligiblePositions: string[];
  status: string | null;
  averagePick: number | null;
  averageRound: number | null;
  percentDrafted: number | null;
}> {
  const content = isRecord(json) ? json.fantasy_content : json;
  const league = flattenYahoo(unwrapNamed(content, "league"));
  return collectionItems(league.players).map((item) => {
    const player = parsePlayer(item);
    const raw = flattenYahoo(unwrapNamed(item, "player"));
    const analysis = flattenYahoo(raw.draft_analysis);
    const pick = num(analysis.average_pick);
    return {
      playerKey: player.playerKey,
      name: player.name,
      editorialTeamAbbr: player.editorialTeamAbbr,
      eligiblePositions: player.eligiblePositions,
      status: player.status,
      averagePick: pick && pick > 0 ? pick : null,
      averageRound: num(analysis.average_round),
      percentDrafted: num(analysis.percent_drafted),
    };
  });
}

export function parseLeagueTeams(json: unknown): Array<{
  teamKey: string;
  name: string;
  waiverPriority: number | null;
  addsUsed: number | null;
  faabBalance: number | null;
}> {
  const content = isRecord(json) ? json.fantasy_content : json;
  const league = flattenYahoo(unwrapNamed(content, "league"));
  return collectionItems(league.teams).map((item) => {
    const team = flattenYahoo(unwrapNamed(item, "team"));
    const adds = flattenYahoo(team.roster_adds);
    return {
      teamKey: text(team.team_key),
      name: text(team.name),
      waiverPriority: num(team.waiver_priority),
      addsUsed: num(adds.value),
      faabBalance: num(team.faab_balance),
    };
  });
}

export function parseTeamMeta(json: unknown): {
  teamKey: string;
  name: string;
  addsUsed: number | null;
  faabBalance: number | null;
  waiverPriority: number | null;
  draftPosition: number | null;
} {
  const content = isRecord(json) ? json.fantasy_content : json;
  const team = flattenYahoo(unwrapNamed(content, "team"));
  const adds = flattenYahoo(team.roster_adds);
  return {
    teamKey: text(team.team_key),
    name: text(team.name),
    addsUsed: num(adds.value),
    faabBalance: num(team.faab_balance),
    waiverPriority: num(team.waiver_priority),
    draftPosition: num(team.draft_position),
  };
}

function parseMinutes(value: unknown): number | null {
  const raw = text(value);
  if (!raw) return null;
  if (raw.includes(":")) {
    const [min, sec] = raw.split(":");
    return (Number(min) || 0) + (Number(sec) || 0) / 60;
  }
  return num(raw);
}

export function parsePlayerStats(
  json: unknown,
  statNames: Map<string, string>,
): Array<{
  playerKey: string;
  name: string;
  points: number | null;
  minutes: number | null;
  stats: Record<string, number>;
}> {
  const content = isRecord(json) ? json.fantasy_content : json;
  const league = flattenYahoo(unwrapNamed(content, "league"));
  const players = collectionItems(league.players).length
    ? collectionItems(league.players)
    : collectionItems(isRecord(content) ? content.players : undefined);

  return players.map((item) => {
    const player = flattenYahoo(unwrapNamed(item, "player"));
    const pointsNode = flattenYahoo(player.player_points);
    const statsNode = flattenYahoo(player.player_stats);
    const stats: Record<string, number> = {};
    for (const statItem of collectionItems(statsNode.stats)) {
      const stat = flattenYahoo(unwrapNamed(statItem, "stat"));
      const id = text(stat.stat_id);
      const display = (statNames.get(id) || id).toLowerCase();
      const value = parseMinutes(stat.value) ?? num(stat.value);
      if (value != null) stats[display] = value;
    }
    const minutes =
      stats.min ??
      stats.minutes ??
      stats["minutes played"] ??
      null;
    return {
      playerKey: text(player.player_key),
      name: playerName(player.name),
      points: num(pointsNode.total),
      minutes,
      stats,
    };
  });
}

export function parseAvailablePlayers(
  json: unknown,
): ReturnType<typeof parsePlayer>[] {
  const content = isRecord(json) ? json.fantasy_content : json;
  const league = flattenYahoo(unwrapNamed(content, "league"));
  return collectionItems(league.players).map((item) => parsePlayer(item));
}

export function yahooErrorMessage(body: string): string {
  const xml = body.match(/<description>([^<]+)<\/description>/i);
  if (xml?.[1]) return xml[1];
  const json = body.match(/"description"\s*:\s*"([^"]+)"/);
  if (json?.[1]) return json[1];
  const textNode = body.match(/<text>([^<]+)<\/text>/i);
  if (textNode?.[1]) return textNode[1];
  return body.slice(0, 300);
}
