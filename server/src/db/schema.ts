import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  yahooGuid: text("yahoo_guid").notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const yahooTokens = pgTable("yahoo_tokens", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  accessTokenEnc: text("access_token_enc").notNull(),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export const oauthStates = pgTable("oauth_states", {
  id: text("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    teamKey: text("team_key").notNull().unique(),
    leagueKey: text("league_key").notNull(),
    name: text("name").notNull(),
    leagueName: text("league_name").notNull(),
    season: text("season").notNull(),
    sport: text("sport").notNull().default("nba"),
    autoLineup: boolean("auto_lineup").notNull().default(true),
    lastLineupRunAt: timestamp("last_lineup_run_at", { withTimezone: true }),
    lastWaiverRunAt: timestamp("last_waiver_run_at", { withTimezone: true }),
    lastTradeRunAt: timestamp("last_trade_run_at", { withTimezone: true }),
    lastOutcomeRunAt: timestamp("last_outcome_run_at", { withTimezone: true }),
    lastLineupResult: jsonb("last_lineup_result").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("teams_user_id_idx").on(t.userId)],
);

export const playerLocks = pgTable(
  "player_locks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    playerKey: text("player_key").notNull(),
    locked: boolean("locked").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("player_locks_team_player_idx").on(t.teamId, t.playerKey)],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("jobs_status_run_after_idx").on(t.status, t.runAfter),
    index("jobs_team_kind_status_idx").on(t.teamId, t.kind, t.status),
  ],
);

export const proposals = pgTable(
  "proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("pending"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    rationale: text("rationale").notNull(),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [index("proposals_team_status_idx").on(t.teamId, t.status)],
);

export const fetchCache = pgTable(
  "fetch_cache",
  {
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("fetch_cache_kind_key_idx").on(t.kind, t.key)],
);

export const waiverDecisions = pgTable(
  "waiver_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    addPlayerKey: text("add_player_key").notNull(),
    addName: text("add_name").notNull(),
    dropPlayerKey: text("drop_player_key"),
    dropName: text("drop_name"),
    action: text("action").notNull(),
    reason: text("reason").notNull(),
    dossier: jsonb("dossier").$type<Record<string, unknown>>().notNull(),
    verdict: jsonb("verdict").$type<Record<string, unknown> | null>(),
    proposalId: uuid("proposal_id").references(() => proposals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    outcomeAt: timestamp("outcome_at", { withTimezone: true }),
    outcome: jsonb("outcome").$type<Record<string, unknown> | null>(),
  },
  (t) => [
    index("waiver_decisions_team_created_idx").on(t.teamId, t.createdAt),
    index("waiver_decisions_outcome_idx").on(t.outcomeAt, t.createdAt),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_events_team_created_idx").on(t.teamId, t.createdAt)],
);

type PerGameLine = { perGame: Record<string, number>; gp: number };

/** One row per Yahoo player per season: identity, market data, and raw per-game lines to blend. */
export const playerProjections = pgTable(
  "player_projections",
  {
    season: text("season").notNull(),
    playerKey: text("player_key").notNull(),
    name: text("name").notNull(),
    team: text("team").notNull(),
    positions: jsonb("positions").$type<string[]>().notNull().default([]),
    espnId: text("espn_id"),
    adp: real("adp"),
    espnAdp: real("espn_adp"),
    yahooRank: integer("yahoo_rank"),
    espnRank: integer("espn_rank"),
    injuryStatus: text("injury_status"),
    projection: jsonb("projection").$type<PerGameLine | null>(),
    lastSeason: jsonb("last_season").$type<PerGameLine | null>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.season, t.playerKey] })],
);

export const drafts = pgTable("drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id")
    .notNull()
    .unique()
    .references(() => teams.id, { onDelete: "cascade" }),
  leagueKey: text("league_key").notNull(),
  /** prep | live | done */
  status: text("status").notNull().default("prep"),
  /** yahoo | manual */
  mode: text("mode").notNull().default("yahoo"),
  /** Public mock room followed without a Yahoo app key. The team id is whose seat this board plays. */
  roomLeagueId: text("room_league_id"),
  roomTeamId: text("room_team_id"),
  draftPosition: integer("draft_position"),
  numTeams: integer("num_teams").notNull(),
  rosterSize: integer("roster_size").notNull(),
  pickSeconds: integer("pick_seconds"),
  draftTime: timestamp("draft_time", { withTimezone: true }),
  plan: jsonb("plan").$type<Record<string, unknown> | null>(),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const draftPicks = pgTable(
  "draft_picks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    draftId: uuid("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "cascade" }),
    pick: integer("pick").notNull(),
    round: integer("round").notNull(),
    teamKey: text("team_key").notNull(),
    playerKey: text("player_key").notNull(),
    /** yahoo | room | manual */
    source: text("source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("draft_picks_draft_pick_idx").on(t.draftId, t.pick)],
);

export const draftRecommendations = pgTable(
  "draft_recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    draftId: uuid("draft_id")
      .notNull()
      .references(() => drafts.id, { onDelete: "cascade" }),
    pick: integer("pick").notNull(),
    boardHash: text("board_hash").notNull(),
    candidates: jsonb("candidates").$type<Record<string, unknown>[]>().notNull(),
    commentary: jsonb("commentary").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("draft_recommendations_board_idx").on(t.draftId, t.pick, t.boardHash)],
);

/** Raw news items pulled from feeds, before the model reads them. */
export const intelItems = pgTable(
  "intel_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    url: text("url"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    author: text("author"),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("intel_items_source_external_idx").on(t.source, t.externalId),
    index("intel_items_processed_idx").on(t.processedAt, t.publishedAt),
  ],
);

/** Structured facts about one player, extracted from one item. */
export const playerIntel = pgTable(
  "player_intel",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => intelItems.id, { onDelete: "cascade" }),
    playerKey: text("player_key").notNull(),
    playerName: text("player_name").notNull(),
    kind: text("kind").notNull(),
    direction: text("direction").notNull(),
    magnitude: real("magnitude").notNull(),
    adjustment: jsonb("adjustment").$type<Record<string, unknown>>().notNull().default({}),
    summary: text("summary").notNull(),
    confidence: real("confidence").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("player_intel_player_published_idx").on(t.playerKey, t.publishedAt)],
);

export const intelSources = pgTable("intel_sources", {
  source: text("source").primaryKey(),
  lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true }),
  cursor: text("cursor"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
});

/**
 * One forecast per player per day. Before opening night the preseason line moves
 * with the news; from then on it is frozen and `current` carries the in-season update.
 */
export const playerForecasts = pgTable(
  "player_forecasts",
  {
    season: text("season").notNull(),
    playerKey: text("player_key").notNull(),
    /** US Eastern date the forecast was made. */
    asOf: text("as_of").notNull(),
    name: text("name").notNull(),
    team: text("team").notNull(),
    positions: jsonb("positions").$type<string[]>().notNull().default([]),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    preseason: jsonb("preseason").$type<Record<string, unknown>>().notNull(),
    current: jsonb("current").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.season, t.playerKey, t.asOf] }), index("player_forecasts_season_as_of_idx").on(t.season, t.asOf)],
);
