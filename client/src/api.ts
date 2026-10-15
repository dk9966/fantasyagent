export type Team = {
  id: string;
  name: string;
  leagueKey: string;
  leagueName: string;
  season: string;
  autoLineup: boolean;
  lastLineupRunAt: string | null;
  lastWaiverRunAt: string | null;
  lastTradeRunAt: string | null;
  lastLineupResult: Record<string, unknown> | null;
};

export type RosterPlayer = {
  playerKey: string;
  name: string;
  editorialTeamAbbr: string;
  eligiblePositions: string[];
  selectedPosition: string;
  status: string | null;
  locked: boolean;
  hasGame: boolean;
  recentPoints: number;
  isEditable: boolean;
};

export type Proposal = {
  id: string;
  teamId: string;
  teamName?: string;
  kind: string;
  status: string;
  payload: Record<string, unknown>;
  rationale: string;
  evidence: Record<string, unknown>;
  createdAt: string;
};

export type AuditEvent = {
  id: string;
  action: string;
  detail: Record<string, unknown>;
  createdAt: string;
};

export type Category = "FG%" | "FT%" | "3PM" | "PTS" | "REB" | "AST" | "STL" | "BLK" | "TO";

export type BoardPlayer = {
  playerKey: string;
  name: string;
  team: string;
  positions: string[];
  adp: number | null;
  yahooRank: number | null;
  espnRank: number | null;
  injuryStatus: string | null;
  gp: number;
  scores: Record<Category, number>;
  availability: number;
};

export type DraftCandidate = {
  player: BoardPlayer;
  score: number;
  winRate: number;
  survivalNext: number;
  likelyAvailableNext: boolean;
  fillsOpenSlot: boolean;
  valueByBuild: Array<{ buildId: string; value: number }>;
  strengths: Category[];
  weaknesses: Category[];
  swings: Category[];
  reasons: string[];
};

export type BuildFit = {
  build: { id: string; punt: Category[] };
  fit: number;
  anchors: BoardPlayer[];
};

export type Rival = {
  slot: number;
  players: number;
  leans: Category[];
  winProb: number;
  expectedCats: number;
  ahead: Category[];
  behind: Category[];
};

export type DraftField = {
  buildId: string;
  winRate: number;
  edge: Partial<Record<Category, number>>;
  rivals: Rival[];
};

export type Draft = {
  id: string;
  status: "prep" | "live" | "done";
  mode: "yahoo" | "practice" | "manual";
  draftPosition: number | null;
  numTeams: number;
  rosterSize: number;
  pickSeconds: number | null;
  draftTime: string | null;
  committedBuild: string | null;
  plan: DraftPlan | null;
  lastSyncAt: string | null;
};

export type DraftPickRow = {
  pick: number;
  round: number;
  teamKey: string;
  playerKey: string;
  source: string;
  name: string;
  team: string;
  positions: string[];
  isOurs: boolean;
  slot: number;
};

export type AvailablePlayer = {
  playerKey: string;
  name: string;
  team: string;
  positions: string[];
  adp: number | null;
  injuryStatus: string | null;
};

export type IntelBullet = {
  id: string;
  kind: string;
  direction: "up" | "down" | "neutral";
  magnitude: number;
  summary: string;
  confidence: number;
  source: string;
  url: string | null;
  title: string;
  publishedAt: string;
};

export type IntelFeedItem = IntelBullet & { playerKey: string; playerName: string };

export type Commentary = {
  pick: string;
  whyNow: string;
  puntImplication: string;
  risks: string[];
  intelCited: string[];
  rationale: string;
};

export type DraftPlan = {
  summary: string;
  builds: Array<{ buildId: string; why: string; anchors: string[] }>;
  rounds: Array<{ round: number; pick: number; targets: Array<{ name: string; why: string }>; fallback: string }>;
  watchouts: string[];
  generatedAt: string;
  slot: number;
};

export type DraftReview = {
  teams: Array<{
    teamKey: string;
    name: string;
    isOurs: boolean;
    scores: Record<Category, number>;
    total: number;
    strong: Category[];
    winProb: number | null;
  }>;
  ourRankByCategory: Record<Category, number>;
  picks: Array<{ pick: number; round: number; took: string; recommended: string | null; followed: boolean }>;
  followedRate: number | null;
};

export type DraftState = {
  intel: Record<string, IntelBullet[]>;
  commentary: { candidates: Array<{ playerKey: string; name: string; score: number }>; commentary: Commentary | null; pending: boolean } | null;
  review: DraftReview | null;
  draft: Draft;
  totalPicks: number;
  currentPick: number;
  round: number;
  onTheClock: "us" | "them" | "done";
  ourSlot: number | null;
  ourPicks: number[];
  ourNextPick: number | null;
  picks: DraftPickRow[];
  available: AvailablePlayer[];
  clockSlot: number | null;
  roster: BoardPlayer[];
  recommendation: {
    round: number;
    currentPick: number;
    ourNextPick: number | null;
    builds: BuildFit[];
    weights: Array<{ buildId: string; weight: number }>;
    openSlots: string[];
    field: DraftField;
    candidates: DraftCandidate[];
  };
  slotNames: Record<number, string>;
  categories: Category[];
  boardHash: string;
};

export type StatLine = Record<"PTS" | "REB" | "AST" | "STL" | "BLK" | "TO" | "3PM" | "FGM" | "FGA" | "FTM" | "FTA" | "MIN", number>;

export type ForecastReason = { feature: string; points: number; minutes: number; games: number };

export type ForecastPlayer = {
  playerKey: string;
  name: string;
  team: string;
  positions: string[];
  marketRank: number | null;
  projectionRank: number;
  age: number | null;
  teamChanged: boolean;
  rookie: boolean;
  baseline: { perGame: StatLine; gp: number };
  preseason: { perGame: StatLine; gp: number; risk: number; reasons: ForecastReason[] };
  current: {
    rest: StatLine;
    season: StatLine;
    gp: number;
    remaining: number;
    played: number;
    teamGames: number;
    freshRole: boolean;
    gamesOut: number;
    news: string[];
  } | null;
  tone: { headlines: number; injury: number; positive: number; negative: number };
  headlines: string[];
};

export type Forecast = { season: string | null; asOf: string | null; fittedOn: number[]; players: ForecastPlayer[] };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    if (!window.location.pathname.startsWith("/login")) {
      window.location.href = "/login";
    }
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const body = await res.text();
    let message = body || res.statusText;
    try {
      const json = JSON.parse(body) as { error?: string };
      if (typeof json.error === "string") message = json.error;
    } catch {
      // The body is not JSON.
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  me: () => request<{ id: string; name: string; teamCount: number }>("/api/me"),
  syncTeams: () => request<{ teams: Team[] }>("/api/teams/sync", { method: "POST" }),
  teams: () => request<{ teams: Team[] }>("/api/teams"),
  team: (id: string) => request<{ team: Team; pendingCount: number }>(`/api/teams/${id}`),
  patchTeam: (id: string, body: { autoLineup: boolean }) =>
    request<{ team: Team }>(`/api/teams/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  roster: (id: string) =>
    request<{
      date: string;
      players: RosterPlayer[];
      lastLineupRunAt: string | null;
      lastLineupResult: Record<string, unknown> | null;
      autoLineup: boolean;
    }>(`/api/teams/${id}/roster`),
  setLock: (id: string, playerKey: string, locked: boolean) =>
    request(`/api/teams/${id}/locks`, {
      method: "POST",
      body: JSON.stringify({ playerKey, locked }),
    }),
  runLineup: (id: string) => request<{ result: Record<string, unknown> }>(`/api/teams/${id}/lineup/run`, { method: "POST" }),
  runWaivers: (id: string) => request<{ result: Record<string, unknown> }>(`/api/teams/${id}/waivers/run`, { method: "POST" }),
  runTrades: (id: string) => request<{ result: Record<string, unknown> }>(`/api/teams/${id}/trades/run`, { method: "POST" }),
  activity: (id: string) => request<{ events: AuditEvent[] }>(`/api/teams/${id}/activity`),
  proposals: () => request<{ proposals: Proposal[] }>("/api/proposals"),
  approve: (id: string) => request(`/api/proposals/${id}/approve`, { method: "POST" }),
  reject: (id: string) => request(`/api/proposals/${id}/reject`, { method: "POST" }),
  draft: (id: string, full = false) => request<DraftState>(`/api/teams/${id}/draft${full ? "?full=1" : ""}`),
  patchDraft: (
    id: string,
    body: { draftPosition?: number | null; committedBuild?: string | null; numTeams?: number; rosterSize?: number },
  ) => request<{ draft: Draft }>(`/api/teams/${id}/draft`, { method: "PATCH", body: JSON.stringify(body) }),
  refreshProjections: (id: string) =>
    request<{ ok: true; players: number }>(`/api/teams/${id}/draft/refresh`, { method: "POST" }),
  draftPick: (id: string, playerKey: string, teamKey?: string) =>
    request(`/api/teams/${id}/draft/picks`, { method: "POST", body: JSON.stringify({ playerKey, teamKey }) }),
  undoDraftPick: (id: string) => request(`/api/teams/${id}/draft/picks/undo`, { method: "POST" }),
  startPractice: (id: string) => request(`/api/teams/${id}/draft/practice`, { method: "POST" }),
  resetDraft: (id: string) => request(`/api/teams/${id}/draft/reset`, { method: "POST" }),
  writeDraftPlan: (id: string) => request<{ plan: DraftPlan }>(`/api/teams/${id}/draft/plan`, { method: "POST" }),
  recentIntel: (limit = 30) => request<{ facts: IntelFeedItem[] }>(`/api/intel/recent?limit=${limit}`),
  runIntel: () => request<Record<string, unknown>>("/api/intel/run", { method: "POST" }),
  forecast: () => request<Forecast>("/api/forecast"),
  refreshForecast: () => request<{ queued: boolean }>("/api/forecast/refresh", { method: "POST" }),
  logout: () => request("/auth/logout", { method: "POST" }),
  localLogin: () => request<{ ok: true }>("/auth/local", { method: "POST" }),
  openLocalDraft: (body: { numTeams: number; rosterSize: number; draftPosition: number | null }) =>
    request<{ teamId: string }>("/api/local-draft", { method: "POST", body: JSON.stringify(body) }),
};
