import { and, eq, gt } from "drizzle-orm";
import { db } from "./db/index.js";
import { fetchCache } from "./db/schema.js";

const memory = new Map<string, { value: unknown; expiresAt: number }>();

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

export async function invalidate(kind: string, key: string): Promise<void> {
  memory.delete(`${kind}:${key}`);
  await db.delete(fetchCache).where(and(eq(fetchCache.kind, kind), eq(fetchCache.key, key)));
}

export async function cached<T>(
  kind: string,
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
): Promise<T> {
  const id = `${kind}:${key}`;
  const now = Date.now();
  const hit = memory.get(id);
  if (hit && hit.expiresAt > now) return hit.value as T;

  const row = await db
    .select()
    .from(fetchCache)
    .where(and(eq(fetchCache.kind, kind), eq(fetchCache.key, key), gt(fetchCache.expiresAt, new Date(now))))
    .then((rows) => rows[0]);
  if (row) {
    memory.set(id, { value: row.value, expiresAt: row.expiresAt.getTime() });
    return row.value as T;
  }

  const value = await load();
  const expiresAt = new Date(now + ttlMs);
  await db
    .insert(fetchCache)
    .values({ kind, key, value: value as Record<string, unknown>, expiresAt })
    .onConflictDoUpdate({ target: [fetchCache.kind, fetchCache.key], set: { value: value as Record<string, unknown>, expiresAt } });
  memory.set(id, { value, expiresAt: expiresAt.getTime() });
  return value;
}
