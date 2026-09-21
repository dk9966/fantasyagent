import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { authRoutes } from "./auth/yahoo.js";
import type { AppEnv } from "./auth/session.js";
import { env } from "./env.js";
import { apiRoutes } from "./routes/api.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

function clientDistDir(): string | null {
  const candidates = [
    resolve(process.cwd(), "../client/dist"),
    resolve(process.cwd(), "../../client/dist"),
    "/app/client/dist",
  ];
  return candidates.find((dir) => existsSync(join(dir, "index.html"))) ?? null;
}

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use(
    "*",
    cors({
      origin: env.publicClientUrl,
      credentials: true,
    }),
  );

  app.get("/health", (c) => c.json({ ok: true, time: new Date().toISOString() }));
  app.route("/auth", authRoutes);
  app.route("/api", apiRoutes);

  const clientDist = clientDistDir();
  if (clientDist) {
    app.get("*", async (c) => {
      const requested = c.req.path === "/" ? "/index.html" : c.req.path;
      const safe = normalize(requested).replace(/^(\.\.[/\\])+/, "");
      const file = join(clientDist, safe);
      if (file.startsWith(clientDist) && existsSync(file)) {
        const body = await readFile(file);
        return c.body(body, 200, {
          "content-type": MIME[extname(file)] || "application/octet-stream",
        });
      }
      const html = await readFile(join(clientDist, "index.html"), "utf8");
      return c.html(html);
    });
  }

  return app;
}
