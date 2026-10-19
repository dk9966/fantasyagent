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
  /** Projected per-game line. */
  line: StatLine;
  scores: Record<Category, number>;
  availability: number;
};

export type DraftCandidate = {
  player: BoardPlayer;
  score: number;
  winRate: number;
  titleOdds: number | null;
  survivalNext: number;
  likelyAvailableNext: boolean;
  /** In a streaming spot, the chance he beats the waiver wire. Null in earlier rounds. */
  keepOdds: number | null;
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
  titleOdds: number | null;
  anchors: BoardPlayer[];
};

export type Rival = {
  slot: number;
  players: number;
  leans: Category[];
  winPct: number;
  expectedCats: number;
  ahead: Category[];
  behind: Category[];
};

export type DraftField = {
  buildId: string;
  scoring: "categories" | "week";
  tilt: number;
  winRate: number;
  edge: Partial<Record<Category, number>>;
  playoff: { qualify: number; weekWin: number; titleOdds: number } | null;
  rivals: Rival[];
};

export type Draft = {
  id: string;
  status: "prep" | "live" | "done";
  mode: "yahoo" | "manual";
  roomLeagueId: string | null;
  roomTeamId: string | null;
  draftPosition: number | null;
  numTeams: number;
  rosterSize: number;
  pickSeconds: number | null;
  draftTime: string | null;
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
    winPct: number | null;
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

export type SeasonLine = { perGame: StatLine; gp: number };
export type BudgetStat = "FGA" | "FTA" | "REB" | "AST";

export type PrepNews = {
  status: "healthy" | "day-to-day" | "injured" | "out-for-season" | "suspended" | "unknown";
  outlook: "up" | "down" | "neutral";
  summary: string;
  reddit: string | null;
  items: Array<{ date: string | null; source: string; title: string; url: string; takeaway: string }>;
  adjustment: { games: number; minutesShift: number; confidence: "low" | "medium" | "high" };
  adjustmentReason: string;
};

export type PrepPlayer = {
  id: string;
  name: string;
  team: string;
  positions: string[];
  yahooStatus: string | null;
  injuryNote: string | null;
  adp: number | null;
  yahooRank: number;
  marketRank: number;
  valueRank: number;
  yahooValueRank: number;
  value: number;
  yahooValue: number;
  minutesSource: "espn" | "last season" | "estimate";
  yahoo: SeasonLine;
  final: SeasonLine;
  lastSeason: SeasonLine | null;
  scores: Record<Category, number>;
  season: Record<Category, number>;
  shift: { minutesFactor: number; usageFactor: Record<BudgetStat, number> };
  news: PrepNews | null;
  notes: string[];
};

export type PrepTeam = {
  team: string;
  players: number;
  minutesLoad: number;
  crowding: Record<BudgetStat, number>;
  usageFactor: Record<BudgetStat, number>;
};

export type PrepBoard = {
  generatedAt: string;
  league: { name: string; numTeams: number; rosterSize: number; draftPicks: number; poolSize: number; categories: Category[] };
  teams: PrepTeam[];
  players: PrepPlayer[];
};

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
  draft: (id: string, full = false, poll = false) => {
    const params = new URLSearchParams();
    if (full) params.set("full", "1");
    if (poll) params.set("poll", "1");
    const query = params.toString();
    return request<DraftState>(`/api/teams/${id}/draft${query ? `?${query}` : ""}`);
  },
  patchDraft: (
    id: string,
    body: { draftPosition?: number | null; numTeams?: number; rosterSize?: number },
  ) => request<{ draft: Draft }>(`/api/teams/${id}/draft`, { method: "PATCH", body: JSON.stringify(body) }),
  refreshProjections: (id: string) =>
    request<{ ok: true; players: number }>(`/api/teams/${id}/draft/refresh`, { method: "POST" }),
  draftPick: (id: string, playerKey: string, teamKey?: string) =>
    request(`/api/teams/${id}/draft/picks`, { method: "POST", body: JSON.stringify({ playerKey, teamKey }) }),
  undoDraftPick: (id: string) => request(`/api/teams/${id}/draft/picks/undo`, { method: "POST" }),
  resetDraft: (id: string) => request(`/api/teams/${id}/draft/reset`, { method: "POST" }),
  followDraftRoom: (id: string, url: string) =>
    request<{ picks: number; unmatched: string[] }>(`/api/teams/${id}/draft/room`, {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  stopDraftRoom: (id: string) => request(`/api/teams/${id}/draft/room`, { method: "DELETE" }),
  writeDraftPlan: (id: string) => request<{ plan: DraftPlan }>(`/api/teams/${id}/draft/plan`, { method: "POST" }),
  recentIntel: (limit = 30) => request<{ facts: IntelFeedItem[] }>(`/api/intel/recent?limit=${limit}`),
  runIntel: () => request<Record<string, unknown>>("/api/intel/run", { method: "POST" }),
  forecast: () => request<Forecast>("/api/forecast"),
  refreshForecast: () => request<{ queued: boolean }>("/api/forecast/refresh", { method: "POST" }),
  prep: () => request<PrepBoard>("/api/prep"),
  logout: () => request("/auth/logout", { method: "POST" }),
  localLogin: () => request<{ ok: true }>("/auth/local", { method: "POST" }),
  openLocalDraft: (body: { numTeams: number; draftPosition: number | null }) =>
    request<{ teamId: string }>("/api/local-draft", { method: "POST", body: JSON.stringify(body) }),
};
