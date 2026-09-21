export type YahooTeamRef = {
  teamKey: string;
  leagueKey: string;
  name: string;
  leagueName: string;
  season: string;
  gameCode: string;
};

export type RosterPlayer = {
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
};

export type RosterSnapshot = {
  teamKey: string;
  date: string | null;
  players: RosterPlayer[];
};

export type LeagueSettings = {
  leagueKey: string;
  name: string;
  editKey: string;
  scoringType: string;
  usesFaab: boolean;
  waiverType: string;
  rosterPositions: { position: string; count: number }[];
  maxWeeklyAdds: number | null;
  statCategories: { statId: string; name: string; displayName: string }[];
  /** Points-league modifiers keyed by stat display name (PTS, REB, ...). Empty for category leagues. */
  statModifiers: Record<string, number>;
  tradeEndDate: string | null;
  endDate: string | null;
  numTeams: number | null;
  /** predraft | draft | postdraft */
  draftStatus: string;
  draftType: string;
  isAuctionDraft: boolean;
  draftTime: Date | null;
  draftPickSeconds: number | null;
};

export type DraftPick = {
  pick: number;
  round: number;
  teamKey: string;
  playerKey: string;
  cost: number | null;
};

export type DraftResults = {
  leagueKey: string;
  draftStatus: string;
  picks: DraftPick[];
};

/** A player in the pre-draft pool with Yahoo's market data attached. */
export type DraftPoolPlayer = {
  playerKey: string;
  name: string;
  editorialTeamAbbr: string;
  eligiblePositions: string[];
  status: string | null;
  averagePick: number | null;
  averageRound: number | null;
  percentDrafted: number | null;
};

export type StatWindow = "season" | "lastweek" | "lastmonth" | "date";

export type LeagueTeam = {
  teamKey: string;
  name: string;
  waiverPriority: number | null;
  addsUsed: number | null;
  faabBalance: number | null;
};

export type PlayerStats = {
  playerKey: string;
  name: string;
  points: number | null;
  minutes: number | null;
  stats: Record<string, number>;
};

export type AvailablePlayer = RosterPlayer & {
  ownership: "fa" | "waiver" | "unknown";
  points: number | null;
  minutes: number | null;
};

export class YahooApiError extends Error {
  status: number;
  body: string;

  constructor(status: number, body: string, message?: string) {
    super(message || `Yahoo API ${status}`);
    this.status = status;
    this.body = body;
  }
}
