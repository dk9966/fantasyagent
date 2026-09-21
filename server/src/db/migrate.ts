import { migrate } from "drizzle-orm/postgres-js/migrator";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./index.js";
import { log } from "../log.js";

const here = fileURLToPath(new URL(".", import.meta.url));

export async function runMigrations(): Promise<void> {
  const migrationsFolder = resolve(here, "../../drizzle");
  await migrate(db, { migrationsFolder });
  log.info("migrations applied");
}

const isCli = process.argv[1]?.includes("migrate");
if (isCli) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((error) => {
      log.error("migration failed", { error: String(error) });
      process.exit(1);
    });
}
