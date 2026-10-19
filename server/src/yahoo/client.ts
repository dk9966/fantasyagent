import { env } from "../env.js";
import { log } from "../log.js";
import {
  parseAvailablePlayers,
  parseDraftPool,
  parseDraftResults,
  parseLeagueSettings,
  parseLeagueTeams,
  parseLoginGuid,
  parseNbaTeams,
  parsePlayerStats,
  parseRoster,
  parseTeamMeta,
  yahooErrorMessage,
} from "./parse.js";
import { YahooApiError } from "./types.js";
import type {
  AvailablePlayer,
  DraftPoolPlayer,
  DraftResults,
  LeagueSettings,
  LeagueTeam,
  PlayerStats,
  RosterSnapshot,
  StatWindow,
  YahooTeamRef,
} from "./types.js";

const API = "https://fantasysports.yahooapis.com/fantasy/v2";
const TOKEN_URL = "https://api.login.yahoo.com/oauth2/get_token";
const AUTH_URL = "https://api.login.yahoo.com/oauth2/request_auth";

export type YahooTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  guid: string;
};

function basicAuth(): string {
  return Buffer.from(`${env.yahooClientId}:${env.yahooClientSecret}`).toString("base64");
}

export function yahooAuthUrl(state: string): string {
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", env.yahooClientId);
  url.searchParams.set("redirect_uri", env.yahooRedirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("language", "en-us");
  url.searchParams.set("scope", "fspt-r");
  url.searchParams.set("state", state);
  return url.toString();
}

async function tokenRequest(body: URLSearchParams): Promise<YahooTokens> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new YahooApiError(res.status, text, yahooErrorMessage(text));
  }
  const json = JSON.parse(text) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    id_token?: string;
    xoauth_yahoo_guid?: string;
  };
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: new Date(Date.now() + json.expires_in * 1000),
    guid: json.xoauth_yahoo_guid || guidFromIdToken(json.id_token),
  };
}

/** `sub` in the OpenID token is the same Yahoo GUID. The payload came from Yahoo's token endpoint. */
function guidFromIdToken(idToken: string | undefined): string {
  const part = idToken?.split(".")[1];
  if (!part) return "";
  try {
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : "";
  } catch {
    return "";
  }
}

/** Fantasy profile for the access token. Used when the token response has no GUID. */
export async function loginGuid(accessToken: string): Promise<string> {
  const res = await fetch(`${API}/users;use_login=1?format=json`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  const body = await res.text();
  if (!res.ok) {
    const message = yahooErrorMessage(body);
    log.warn("yahoo profile lookup failed", { status: res.status, message });
    throw new YahooApiError(res.status, body, message);
  }
  try {
    return parseLoginGuid(JSON.parse(body));
  } catch {
    return "";
  }
}

export function exchangeCode(code: string): Promise<YahooTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    redirect_uri: env.yahooRedirectUri,
    code,
  });
  return tokenRequest(body);
}

export function refreshAccessToken(refreshToken: string): Promise<YahooTokens> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    redirect_uri: env.yahooRedirectUri,
    refresh_token: refreshToken,
  });
  return tokenRequest(body);
}

export class YahooClient {
  constructor(
    private accessToken: string,
    private readonly refresh: () => Promise<string>,
  ) {}

  private async request(
    path: string,
    init: RequestInit = {},
    retried = false,
  ): Promise<unknown> {
    const method = (init.method || "GET").toUpperCase();
    const write = method !== "GET";
    const url = path.startsWith("http")
      ? path
      : write
        ? `${API}${path}`
        : `${API}${path}${path.includes("?") ? "&" : "?"}format=json`;
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        Accept: "application/json",
        ...init.headers,
      },
    });
    const body = await res.text();
    if (res.status === 401 && !retried) {
      this.accessToken = await this.refresh();
      return this.request(path, init, true);
    }
    if (!res.ok) {
      const message = yahooErrorMessage(body);
      log.warn("yahoo request failed", { path, status: res.status, message });
      throw new YahooApiError(res.status, body, message);
    }
    if (!body) return null;
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  }

  /** Same JSON the public feed returns, authorized as this user. */
  read(path: string): Promise<unknown> {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    return this.request(normalized);
  }

  async listNbaTeams(): Promise<YahooTeamRef[]> {
    const json = await this.request(
      "/users;use_login=1/games;game_codes=nba/leagues/teams",
    );
    return parseNbaTeams(json);
  }

  async leagueSettings(leagueKey: string): Promise<LeagueSettings> {
    const json = await this.request(`/league/${leagueKey}/settings`);
    return parseLeagueSettings(json);
  }

  async roster(teamKey: string, date?: string): Promise<RosterSnapshot> {
    const suffix = date ? `;date=${date}` : "";
    const json = await this.request(`/team/${teamKey}/roster${suffix}/players`);
    return parseRoster(json);
  }

  async teamMeta(teamKey: string): Promise<ReturnType<typeof parseTeamMeta>> {
    const json = await this.request(`/team/${teamKey}`);
    return parseTeamMeta(json);
  }

  async leagueTeams(leagueKey: string): Promise<LeagueTeam[]> {
    const json = await this.request(`/league/${leagueKey}/teams`);
    return parseLeagueTeams(json);
  }

  async playerStats(
    leagueKey: string,
    playerKeys: string[],
    opts: { type: StatWindow; date?: string },
    statNames: Map<string, string>,
  ): Promise<PlayerStats[]> {
    if (!playerKeys.length) return [];
    const chunks: string[][] = [];
    for (let i = 0; i < playerKeys.length; i += 20) {
      chunks.push(playerKeys.slice(i, i + 20));
    }
    const out: PlayerStats[] = [];
    for (const chunk of chunks) {
      const type =
        opts.type === "date" && opts.date
          ? `type=date;date=${opts.date}`
          : `type=${opts.type}`;
      const json = await this.request(
        `/league/${leagueKey}/players;player_keys=${chunk.join(",")}/stats;${type}`,
      );
      out.push(...parsePlayerStats(json, statNames));
    }
    return out;
  }

  async availablePlayers(
    leagueKey: string,
    opts: {
      sort?: "AR" | "PTS";
      sortType: "season" | "lastweek" | "lastmonth" | "date";
      sortDate?: string;
      start?: number;
      count?: number;
      search?: string;
    },
  ): Promise<AvailablePlayer[]> {
    const count = opts.count ?? 25;
    const start = opts.start ?? 0;
    const sort = opts.sort ?? "PTS";
    const date = opts.sortDate ? `;sort_date=${opts.sortDate}` : "";
    const search = opts.search ? `;search=${encodeURIComponent(opts.search)}` : "";
    const json = await this.request(
      `/league/${leagueKey}/players;status=A${search};sort=${sort};sort_type=${opts.sortType}${date};start=${start};count=${count};out=ownership,percent_owned`,
    );
    return parseAvailablePlayers(json).map((player) => ({
      ...player,
      points: null,
      minutes: null,
    }));
  }

  async draftResults(leagueKey: string): Promise<DraftResults> {
    const json = await this.request(`/league/${leagueKey}/draftresults`);
    return parseDraftResults(json);
  }

  /** The league's player pool by Yahoo preseason rank, with ADP, 25 per page. */
  async draftPool(leagueKey: string, opts: { start?: number; count?: number } = {}): Promise<DraftPoolPlayer[]> {
    const count = opts.count ?? 25;
    const start = opts.start ?? 0;
    const json = await this.request(
      `/league/${leagueKey}/players;sort=OR;start=${start};count=${count}/draft_analysis`,
    );
    return parseDraftPool(json);
  }

  async putRoster(
    teamKey: string,
    xml: string,
  ): Promise<void> {
    await this.request(`/team/${teamKey}/roster`, {
      method: "PUT",
      headers: { "Content-Type": "application/xml" },
      body: xml,
    });
  }

  async postTransaction(leagueKey: string, xml: string): Promise<unknown> {
    return this.request(`/league/${leagueKey}/transactions`, {
      method: "POST",
      headers: { "Content-Type": "application/xml" },
      body: xml,
    });
  }
}
