import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { teams } from "../db/schema.js";

/** The team row when it belongs to `userId`, else null. */
export async function ownedTeam(userId: string, teamId: string) {
  const team = await db.select().from(teams).where(eq(teams.id, teamId)).then((rows) => rows[0]);
  if (!team || team.userId !== userId) return null;
  return team;
}
