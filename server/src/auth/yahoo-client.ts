import { eq } from "drizzle-orm";
import { decrypt, encrypt } from "../crypto.js";
import { db } from "../db/index.js";
import { yahooTokens } from "../db/schema.js";
import { refreshAccessToken, YahooClient } from "../yahoo/client.js";

export class YahooNotConnectedError extends Error {
  constructor() {
    super("Yahoo is not connected for this user");
    this.name = "YahooNotConnectedError";
  }
}

export async function yahooForUser(userId: string): Promise<YahooClient> {
  const row = await db
    .select()
    .from(yahooTokens)
    .where(eq(yahooTokens.userId, userId))
    .then((rows) => rows[0]);
  if (!row) throw new YahooNotConnectedError();

  let access = decrypt(row.accessTokenEnc);
  let refresh = decrypt(row.refreshTokenEnc);

  const persist = async (nextAccess: string, nextRefresh: string, expiresAt: Date) => {
    access = nextAccess;
    refresh = nextRefresh;
    await db
      .update(yahooTokens)
      .set({
        accessTokenEnc: encrypt(nextAccess),
        refreshTokenEnc: encrypt(nextRefresh),
        expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(yahooTokens.userId, userId));
  };

  if (row.expiresAt.getTime() < Date.now() + 60_000) {
    const next = await refreshAccessToken(refresh);
    await persist(next.accessToken, next.refreshToken || refresh, next.expiresAt);
  }

  return new YahooClient(access, async () => {
    const next = await refreshAccessToken(refresh);
    await persist(next.accessToken, next.refreshToken || refresh, next.expiresAt);
    return next.accessToken;
  });
}
