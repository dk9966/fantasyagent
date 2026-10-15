import { cached, DAY, HOUR } from "../cache.js";
import { log } from "../log.js";
import { normalizeAbbr } from "./schedule.js";

const SITE = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const WEB = "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba";

export type EspnAthlete = { id: string; name: string; teamAbbr: string; position: string };

export type GameLine = {
  date: string;
  opponent: string;
  minutes: number;
  stats: Record<string, number>;
};

export type NewsItem = { headline: string; description: string; published: string };

export type InjuryReport = {
  athleteId: string;
  name: string;
  position: string;
  status: string;
  comment: string;
  returnDate: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function getJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      log.warn("espn fetch failed", { url, status: res.status });
      return null;
    }
    return await res.json();
  } catch (error) {
    log.warn("espn fetch error", { url, error: String(error) });
    return null;
  }
}

/** ISO birth date from ESPN's athlete record, or null. */
export async function athleteBirthDate(espnId: string): Promise<string | null> {
  const json = await getJson(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/athletes/${espnId}`);
  return isRecord(json) && typeof json.dateOfBirth === "string" ? json.dateOfBirth : null;
}

export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, "")
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function athleteIndex(): Promise<EspnAthlete[]> {
  return cached("espn_athletes", "nba", DAY, async () => {
    const teamsJson = await getJson(`${SITE}/teams`);
    const teamNodes: unknown[] =
      (isRecord(teamsJson) &&
        Array.isArray(teamsJson.sports) &&
        isRecord(teamsJson.sports[0]) &&
        Array.isArray(teamsJson.sports[0].leagues) &&
        isRecord(teamsJson.sports[0].leagues[0]) &&
        Array.isArray(teamsJson.sports[0].leagues[0].teams) &&
        teamsJson.sports[0].leagues[0].teams) ||
      [];

    const out: EspnAthlete[] = [];
    for (const node of teamNodes) {
      const team = isRecord(node) && isRecord(node.team) ? node.team : null;
      if (!team) continue;
      const teamId = String(team.id ?? "");
      const abbr = normalizeAbbr(String(team.abbreviation ?? ""));
      const roster = await getJson(`${SITE}/teams/${teamId}/roster`);
      const athletes = isRecord(roster) && Array.isArray(roster.athletes) ? roster.athletes : [];
      for (const athlete of athletes) {
        if (!isRecord(athlete)) continue;
        const position = isRecord(athlete.position) ? String(athlete.position.abbreviation ?? "") : "";
        out.push({
          id: String(athlete.id ?? ""),
          name: String(athlete.fullName ?? athlete.displayName ?? ""),
          teamAbbr: abbr,
          position,
        });
      }
    }
    return out;
  });
}

export function matchAthlete(index: EspnAthlete[], name: string, teamAbbr: string): EspnAthlete | null {
  const wanted = normalizeName(name);
  const team = normalizeAbbr(teamAbbr);
  const byName = index.filter((a) => normalizeName(a.name) === wanted);
  if (!byName.length) return null;
  return byName.find((a) => a.teamAbbr === team) ?? (byName.length === 1 ? byName[0]! : null);
}

/** ESPN box keys to Yahoo display names so one value function serves both sources. */
const TO_YAHOO: Record<string, string> = {
  PTS: "PTS",
  REB: "REB",
  AST: "AST",
  STL: "ST",
  BLK: "BLK",
  TO: "TO",
  "3PM": "3PTM",
  "3PA": "3PTA",
  FGM: "FGM",
  FGA: "FGA",
  FTM: "FTM",
  FTA: "FTA",
  PF: "PF",
  OREB: "OREB",
  DREB: "DREB",
};

export function toYahooStats(line: GameLine): Record<string, number> {
  const out: Record<string, number> = { MIN: line.minutes };
  for (const [key, value] of Object.entries(line.stats)) {
    const name = TO_YAHOO[key];
    if (name) out[name] = value;
  }
  if (line.stats.FGA) out["FG%"] = (line.stats.FGM ?? 0) / line.stats.FGA;
  if (line.stats.FTA) out["FT%"] = (line.stats.FTM ?? 0) / line.stats.FTA;
  return out;
}

const ESPN_POSITION_GROUPS: Record<string, string[]> = {
  G: ["PG", "SG", "G"],
  F: ["SF", "PF", "F"],
  C: ["C"],
  PG: ["PG", "G"],
  SG: ["SG", "G"],
  SF: ["SF", "F"],
  PF: ["PF", "F"],
};

export function positionsOverlap(espnPosition: string, yahooPositions: string[]): boolean {
  const group = ESPN_POSITION_GROUPS[espnPosition.toUpperCase()] ?? [];
  return group.some((p) => yahooPositions.includes(p));
}

function parseMadeAttempt(value: string): [number, number] {
  const [made, att] = value.split("-").map((n) => Number(n));
  return [Number.isFinite(made) ? made! : 0, Number.isFinite(att) ? att! : 0];
}

function lineFromStats(labels: string[], stats: string[]): { minutes: number; stats: Record<string, number> } {
  const out: Record<string, number> = {};
  let minutes = 0;
  labels.forEach((label, i) => {
    const raw = stats[i];
    if (raw == null) return;
    switch (label) {
      case "MIN":
        minutes = Number(raw) || 0;
        break;
      case "FG": {
        const [m, a] = parseMadeAttempt(raw);
        out.FGM = m;
        out.FGA = a;
        break;
      }
      case "3PT": {
        const [m, a] = parseMadeAttempt(raw);
        out["3PM"] = m;
        out["3PA"] = a;
        break;
      }
      case "FT": {
        const [m, a] = parseMadeAttempt(raw);
        out.FTM = m;
        out.FTA = a;
        break;
      }
      case "REB":
      case "AST":
      case "BLK":
      case "STL":
      case "PF":
      case "TO":
      case "PTS":
      case "OREB":
      case "DREB":
        out[label] = Number(raw) || 0;
        break;
      default:
        break;
    }
  });
  return { minutes, stats: out };
}

export function gameLog(athleteId: string, limit = 10): Promise<GameLine[]> {
  return cached("espn_gamelog", athleteId, 6 * HOUR, async () => {
    const json = await getJson(`${WEB}/athletes/${athleteId}/gamelog`);
    if (!isRecord(json)) return [];
    const labels = Array.isArray(json.labels) ? json.labels.map(String) : [];
    const events = isRecord(json.events) ? json.events : {};
    const lines: GameLine[] = [];
    const seasonTypes = Array.isArray(json.seasonTypes) ? json.seasonTypes : [];
    for (const seasonType of seasonTypes) {
      const categories = isRecord(seasonType) && Array.isArray(seasonType.categories) ? seasonType.categories : [];
      for (const category of categories) {
        const items = isRecord(category) && Array.isArray(category.events) ? category.events : [];
        for (const item of items) {
          if (!isRecord(item)) continue;
          const event = events[String(item.eventId ?? "")];
          const meta = isRecord(event) ? event : {};
          const stats = Array.isArray(item.stats) ? item.stats.map(String) : [];
          const parsed = lineFromStats(labels, stats);
          const opponent = isRecord(meta.opponent) ? String(meta.opponent.abbreviation ?? "") : "";
          lines.push({
            date: String(meta.gameDate ?? "").slice(0, 10),
            opponent,
            minutes: parsed.minutes,
            stats: parsed.stats,
          });
        }
      }
    }
    lines.sort((a, b) => (a.date < b.date ? 1 : -1));
    return lines.slice(0, limit);
  });
}

function collectNews(node: unknown, out: NewsItem[], depth = 0): void {
  if (depth > 6) return;
  if (Array.isArray(node)) {
    for (const item of node) collectNews(item, out, depth + 1);
    return;
  }
  if (!isRecord(node)) return;
  const headline = typeof node.headline === "string" ? node.headline : null;
  const description =
    typeof node.description === "string"
      ? node.description
      : typeof node.story === "string"
        ? node.story
        : null;
  if (headline && description) {
    const raw = String(node.published ?? node.lastModified ?? "");
    const parsed = new Date(raw);
    out.push({
      headline,
      description: description.replace(/<[^>]+>/g, "").slice(0, 600),
      published: Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString(),
    });
    return;
  }
  for (const value of Object.values(node)) collectNews(value, out, depth + 1);
}

/** Player-specific notes (RotoWire blurbs) first, then general articles tagged with the player. */
export async function playerNews(athleteId: string, playerName: string, limit = 5): Promise<NewsItem[]> {
  const items = await fetchNews(athleteId);
  const lastName = normalizeName(playerName).split(" ").pop() ?? "";
  const mentions = (item: NewsItem) => normalizeName(`${item.headline} ${item.description}`).includes(lastName);
  return [...items]
    .sort((a, b) => Number(mentions(b)) - Number(mentions(a)) || (a.published < b.published ? 1 : -1))
    .slice(0, limit);
}

function fetchNews(athleteId: string): Promise<NewsItem[]> {
  return cached("espn_news", athleteId, 6 * HOUR, async () => {
    const [news, overview] = await Promise.all([
      getJson(`${SITE}/athletes/${athleteId}/news`),
      getJson(`${WEB}/athletes/${athleteId}/overview`),
    ]);
    const items: NewsItem[] = [];
    collectNews(news, items);
    collectNews(overview, items);
    const seen = new Set<string>();
    const unique = items.filter((item) => {
      const key = item.headline.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    unique.sort((a, b) => (a.published < b.published ? 1 : -1));
    return unique.slice(0, 15);
  });
}

/** The injuries feed omits athlete.id; it only appears inside the player-card link. */
function athleteIdFrom(athlete: Record<string, unknown>): string {
  if (athlete.id != null) return String(athlete.id);
  const links = Array.isArray(athlete.links) ? athlete.links : [];
  for (const link of links) {
    const href = isRecord(link) && typeof link.href === "string" ? link.href : "";
    const match = href.match(/\/id\/(\d+)\//);
    if (match?.[1]) return match[1];
  }
  return "";
}

export function leagueInjuries(): Promise<InjuryReport[]> {
  return cached("espn_injuries", "nba", HOUR, async () => {
    const json = await getJson(`${SITE}/injuries`);
    const blocks = isRecord(json) && Array.isArray(json.injuries) ? json.injuries : [];
    const out: InjuryReport[] = [];
    for (const block of blocks) {
      const items = isRecord(block) && Array.isArray(block.injuries) ? block.injuries : [];
      for (const item of items) {
        if (!isRecord(item)) continue;
        const athlete = isRecord(item.athlete) ? item.athlete : {};
        const position = isRecord(athlete.position) ? String(athlete.position.abbreviation ?? "") : "";
        const details = isRecord(item.details) ? item.details : {};
        out.push({
          athleteId: athleteIdFrom(athlete),
          name: String(athlete.displayName ?? athlete.fullName ?? ""),
          position,
          status: String(item.status ?? ""),
          comment: String(item.shortComment ?? item.longComment ?? "").slice(0, 300),
          returnDate: details.returnDate ? String(details.returnDate).slice(0, 10) : null,
        });
      }
    }
    return out;
  });
}
