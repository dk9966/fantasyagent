import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { runMigrations } from "./db/migrate.js";
import { env } from "./env.js";
import { holdAwake } from "./awake.js";
import { startScheduler } from "./jobs/scheduler.js";
import { log } from "./log.js";

const certDir = resolve(process.cwd(), "certs");
const certFile = resolve(certDir, "cert.pem");
const keyFile = resolve(certDir, "key.pem");

/** Yahoo's app form only accepts an https redirect, including https://localhost. */
function ensureLocalCert(): boolean {
  if (existsSync(certFile) && existsSync(keyFile)) return true;
  mkdirSync(certDir, { recursive: true });
  const made = spawnSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-keyout", keyFile, "-out", certFile, "-days", "825", "-nodes", "-subj", "/CN=localhost"],
    { stdio: "ignore" },
  );
  return made.status === 0 && existsSync(certFile);
}

async function main() {
  await runMigrations();
  holdAwake();
  startScheduler();
  const app = createApp();
  const https = ensureLocalCert();
  serve(
    {
      fetch: app.fetch,
      port: env.port,
      ...(https
        ? { createServer, serverOptions: { key: readFileSync(keyFile), cert: readFileSync(certFile) } }
        : {}),
    },
    (info) => {
      log.info("server listening", { port: info.port, https });
    },
  );
}

main().catch((error) => {
  log.error("fatal", { error: String(error) });
  process.exit(1);
});
