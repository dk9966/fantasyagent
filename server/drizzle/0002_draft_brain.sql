CREATE TABLE IF NOT EXISTS "player_projections" (
  "season" text NOT NULL,
  "player_key" text NOT NULL,
  "name" text NOT NULL,
  "team" text NOT NULL,
  "positions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "espn_id" text,
  "adp" real,
  "espn_adp" real,
  "yahoo_rank" integer,
  "espn_rank" integer,
  "injury_status" text,
  "projection" jsonb,
  "last_season" jsonb,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("season", "player_key")
);

CREATE TABLE IF NOT EXISTS "drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "team_id" uuid NOT NULL UNIQUE REFERENCES "teams"("id") ON DELETE CASCADE,
  "league_key" text NOT NULL,
  "status" text NOT NULL DEFAULT 'prep',
  "mode" text NOT NULL DEFAULT 'yahoo',
  "draft_position" integer,
  "num_teams" integer NOT NULL,
  "roster_size" integer NOT NULL,
  "pick_seconds" integer,
  "draft_time" timestamptz,
  "committed_build" text,
  "plan" jsonb,
  "last_sync_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "draft_picks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "draft_id" uuid NOT NULL REFERENCES "drafts"("id") ON DELETE CASCADE,
  "pick" integer NOT NULL,
  "round" integer NOT NULL,
  "team_key" text NOT NULL,
  "player_key" text NOT NULL,
  "source" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "draft_picks_draft_pick_idx" ON "draft_picks" ("draft_id", "pick");

CREATE TABLE IF NOT EXISTS "draft_recommendations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "draft_id" uuid NOT NULL REFERENCES "drafts"("id") ON DELETE CASCADE,
  "pick" integer NOT NULL,
  "board_hash" text NOT NULL,
  "candidates" jsonb NOT NULL,
  "commentary" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "draft_recommendations_board_idx" ON "draft_recommendations" ("draft_id", "pick", "board_hash");

CREATE TABLE IF NOT EXISTS "intel_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "source" text NOT NULL,
  "external_id" text NOT NULL,
  "url" text,
  "title" text NOT NULL,
  "body" text NOT NULL DEFAULT '',
  "author" text,
  "published_at" timestamptz NOT NULL,
  "fetched_at" timestamptz NOT NULL DEFAULT now(),
  "processed_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "intel_items_source_external_idx" ON "intel_items" ("source", "external_id");
CREATE INDEX IF NOT EXISTS "intel_items_processed_idx" ON "intel_items" ("processed_at", "published_at");

CREATE TABLE IF NOT EXISTS "player_intel" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "item_id" uuid NOT NULL REFERENCES "intel_items"("id") ON DELETE CASCADE,
  "player_key" text NOT NULL,
  "player_name" text NOT NULL,
  "kind" text NOT NULL,
  "direction" text NOT NULL,
  "magnitude" real NOT NULL,
  "adjustment" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "summary" text NOT NULL,
  "confidence" real NOT NULL,
  "published_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "player_intel_player_published_idx" ON "player_intel" ("player_key", "published_at");

CREATE TABLE IF NOT EXISTS "intel_sources" (
  "source" text PRIMARY KEY,
  "last_fetched_at" timestamptz,
  "cursor" text,
  "meta" jsonb NOT NULL DEFAULT '{}'::jsonb
);
