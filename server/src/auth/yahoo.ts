import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { encrypt } from "../crypto.js";
import { db } from "../db/index.js";
import { users, yahooTokens } from "../db/schema.js";
import { env } from "../env.js";
import { log } from "../log.js";
import {
  consumeOauthState,
  createOauthState,
  createSession,
  destroySession,
  type AppEnv,
} from "./session.js";
import { exchangeCode, yahooAuthUrl } from "../yahoo/client.js";

export const authRoutes = new Hono<AppEnv>();

authRoutes.get("/yahoo", async (c) => {
  if (!env.yahooClientId || !env.yahooClientSecret) {
    return c.json(
      { error: "Yahoo OAuth is not configured. Set YAHOO_CLIENT_ID and YAHOO_CLIENT_SECRET." },
      500,
    );
  }
  const state = await createOauthState();
  return c.redirect(yahooAuthUrl(state));
});

authRoutes.get("/yahoo/callback", async (c) => {
  const error = c.req.query("error");
  if (error) {
    log.warn("yahoo oauth error", { error });
    return c.redirect(`${env.publicClientUrl}/login?error=${encodeURIComponent(error)}`);
  }
  const code = c.req.query("code");
  const state = c.req.query("state");
  if (!code || !state || !(await consumeOauthState(state))) {
    return c.redirect(`${env.publicClientUrl}/login?error=invalid_state`);
  }
  const tokens = await exchangeCode(code);
  if (!tokens.guid) {
    return c.redirect(`${env.publicClientUrl}/login?error=missing_guid`);
  }

  const existing = await db
    .select()
    .from(users)
    .where(eq(users.yahooGuid, tokens.guid))
    .then((rows) => rows[0]);

  const name = existing?.name || "Yahoo manager";
  let userId = existing?.id;
  if (!userId) {
    const created = await db
      .insert(users)
      .values({ yahooGuid: tokens.guid, name })
      .returning({ id: users.id });
    userId = created[0]!.id;
  }

  await db
    .insert(yahooTokens)
    .values({
      userId,
      accessTokenEnc: encrypt(tokens.accessToken),
      refreshTokenEnc: encrypt(tokens.refreshToken),
      expiresAt: tokens.expiresAt,
    })
    .onConflictDoUpdate({
      target: yahooTokens.userId,
      set: {
        accessTokenEnc: encrypt(tokens.accessToken),
        refreshTokenEnc: encrypt(tokens.refreshToken),
        expiresAt: tokens.expiresAt,
        updatedAt: new Date(),
      },
    });

  await createSession(c, userId);
  return c.redirect(`${env.publicClientUrl}/teams`);
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});
