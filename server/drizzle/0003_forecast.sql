CREATE TABLE IF NOT EXISTS "player_forecasts" (
  "season" text NOT NULL,
  "player_key" text NOT NULL,
  "as_of" text NOT NULL,
  "name" text NOT NULL,
  "team" text NOT NULL,
  "positions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "input" jsonb NOT NULL,
  "preseason" jsonb NOT NULL,
  "current" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("season", "player_key", "as_of")
);
CREATE INDEX IF NOT EXISTS "player_forecasts_season_as_of_idx" ON "player_forecasts" ("season", "as_of");
