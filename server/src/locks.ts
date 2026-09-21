import { and, eq, inArray, notInArray } from "drizzle-orm";
import { db } from "./db/index.js";
import { playerLocks } from "./db/schema.js";

export async function ensureLocks(teamId: string, playerKeys: string[]): Promise<void> {
  if (!playerKeys.length) return;
  const existing = await db
    .select()
    .from(playerLocks)
    .where(eq(playerLocks.teamId, teamId));
  const have = new Set(existing.map((row) => row.playerKey));
  const missing = playerKeys.filter((key) => !have.has(key));
  if (missing.length) {
    await db.insert(playerLocks).values(
      missing.map((playerKey) => ({
        teamId,
        playerKey,
        locked: true,
      })),
    );
  }
  const extra = existing.filter((row) => !playerKeys.includes(row.playerKey));
  if (extra.length) {
    await db.delete(playerLocks).where(
      and(
        eq(playerLocks.teamId, teamId),
        notInArray(
          playerLocks.playerKey,
          playerKeys,
        ),
      ),
    );
  }
}

export async function lockMap(teamId: string): Promise<Map<string, boolean>> {
  const rows = await db
    .select()
    .from(playerLocks)
    .where(eq(playerLocks.teamId, teamId));
  return new Map(rows.map((row) => [row.playerKey, row.locked]));
}

export async function setLock(
  teamId: string,
  playerKey: string,
  locked: boolean,
): Promise<void> {
  await db
    .insert(playerLocks)
    .values({ teamId, playerKey, locked })
    .onConflictDoUpdate({
      target: [playerLocks.teamId, playerLocks.playerKey],
      set: { locked, updatedAt: new Date() },
    });
}

export async function locksForPlayers(
  teamId: string,
  playerKeys: string[],
): Promise<Map<string, boolean>> {
  if (!playerKeys.length) return new Map();
  const rows = await db
    .select()
    .from(playerLocks)
    .where(and(eq(playerLocks.teamId, teamId), inArray(playerLocks.playerKey, playerKeys)));
  return new Map(rows.map((row) => [row.playerKey, row.locked]));
}
