import { readFile } from "node:fs/promises";
import { Hono } from "hono";
import type { AppEnv } from "../auth/session.js";
import { BOARD_FILE } from "../prep/run.js";

export const prepRoutes = new Hono<AppEnv>();

/** The board is built offline (`pnpm --filter server prep`); this only serves the latest file. */
prepRoutes.get("/prep", async (c) => {
  const board = await readFile(BOARD_FILE, "utf8").catch(() => null);
  if (!board) return c.json({ error: "No prep board yet. Run `pnpm --filter server prep`." }, 404);
  return c.body(board, 200, { "content-type": "application/json" });
});
