ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "last_outcome_run_at" timestamptz;

CREATE TABLE IF NOT EXISTS "fetch_cache" (
  "kind" text NOT NULL,
  "key" text NOT NULL,
  "value" jsonb NOT NULL,
  "expires_at" timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "fetch_cache_kind_key_idx" ON "fetch_cache" ("kind", "key");

CREATE TABLE IF NOT EXISTS "waiver_decisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "team_id" uuid NOT NULL REFERENCES "teams"("id") ON DELETE CASCADE,
  "add_player_key" text NOT NULL,
  "add_name" text NOT NULL,
  "drop_player_key" text,
  "drop_name" text,
  "action" text NOT NULL,
  "reason" text NOT NULL,
  "dossier" jsonb NOT NULL,
  "verdict" jsonb,
  "proposal_id" uuid REFERENCES "proposals"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "outcome_at" timestamptz,
  "outcome" jsonb
);
CREATE INDEX IF NOT EXISTS "waiver_decisions_team_created_idx" ON "waiver_decisions" ("team_id", "created_at");
CREATE INDEX IF NOT EXISTS "waiver_decisions_outcome_idx" ON "waiver_decisions" ("outcome_at", "created_at");
