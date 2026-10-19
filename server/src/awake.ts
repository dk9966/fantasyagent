import { spawn } from "node:child_process";
import { log } from "./log.js";

/**
 * Stop a Mac from idle-sleeping while this process is alive. The screen can
 * still turn off. Closing the lid sleeps the machine anyway; caffeinate does
 * not override that. No-op anywhere else.
 */
export function holdAwake(): void {
  if (process.platform !== "darwin") return;
  const child = spawn("caffeinate", ["-is", "-w", String(process.pid)], { stdio: "ignore", detached: true });
  child.on("error", (error) => log.warn("could not hold the Mac awake", { error: String(error) }));
  child.unref();
  log.info("holding the Mac awake; the screen can sleep, leave the lid open");
}
