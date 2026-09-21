import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { runMigrations } from "./db/migrate.js";
import { env } from "./env.js";
import { startScheduler } from "./jobs/scheduler.js";
import { log } from "./log.js";

async function main() {
  await runMigrations();
  startScheduler();
  const app = createApp();
  serve({ fetch: app.fetch, port: env.port }, (info) => {
    log.info("server listening", { port: info.port });
  });
}

main().catch((error) => {
  log.error("fatal", { error: String(error) });
  process.exit(1);
});
