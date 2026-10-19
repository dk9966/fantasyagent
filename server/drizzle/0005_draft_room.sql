ALTER TABLE "drafts" ADD COLUMN IF NOT EXISTS "room_league_id" text;
ALTER TABLE "drafts" ADD COLUMN IF NOT EXISTS "room_team_id" text;
