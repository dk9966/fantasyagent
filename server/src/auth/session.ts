import { and, eq, gt } from "drizzle-orm";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context, MiddlewareHandler } from "hono";
import { randomToken } from "../crypto.js";
import { db } from "../db/index.js";
import { oauthStates, sessions, users } from "../db/schema.js";
import { env } from "../env.js";

const COOKIE = "fa_session";
const WEEK = 1000 * 60 * 60 * 24 * 30;

type SessionVars = { userId: string; userName: string };

export type AppEnv = { Variables: SessionVars };

function cookieOpts() {
  return {
    httpOnly: true,
    path: "/",
    sameSite: "Lax" as const,
    secure: env.isProd,
  };
}

export async function createSession(c: Context, userId: string): Promise<void> {
  const id = randomToken(32);
  const expiresAt = new Date(Date.now() + WEEK);
  await db.insert(sessions).values({ id, userId, expiresAt });
  setCookie(c, COOKIE, id, { ...cookieOpts(), expires: expiresAt });
}

export async function destroySession(c: Context): Promise<void> {
  const id = getCookie(c, COOKIE);
  if (id) {
    await db.delete(sessions).where(eq(sessions.id, id));
  }
  deleteCookie(c, COOKIE, { path: "/" });
}

export async function createOauthState(): Promise<string> {
  const id = randomToken(16);
  await db.insert(oauthStates).values({ id });
  return id;
}

export async function consumeOauthState(id: string): Promise<boolean> {
  const cutoff = new Date(Date.now() - 10 * 60 * 1000);
  const rows = await db
    .delete(oauthStates)
    .where(and(eq(oauthStates.id, id), gt(oauthStates.createdAt, cutoff)))
    .returning({ id: oauthStates.id });
  return rows.length > 0;
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const id = getCookie(c, COOKIE);
  if (!id) return c.json({ error: "unauthorized" }, 401);
  const row = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      userId: users.id,
      userName: users.name,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .then((rows) => rows[0]);
  if (!row || row.expiresAt.getTime() < Date.now()) {
    return c.json({ error: "unauthorized" }, 401);
  }
  c.set("userId", row.userId);
  c.set("userName", row.userName);
  await next();
};
