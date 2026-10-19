import { env } from "./env.js";
import { log } from "./log.js";

export type NotifyPriority = "default" | "high" | "urgent";

/**
 * Push to the ntfy topic in NTFY_URL. Title and link ride in the query so names like Jokić survive.
 * Live add/drop uses urgent so the phone treats it as time-sensitive while the game is on.
 */
export async function notify(message: { title: string; body: string; link?: string; priority?: NotifyPriority }): Promise<void> {
  if (!env.ntfyUrl) return;
  const url = new URL(env.ntfyUrl);
  url.searchParams.set("title", message.title);
  if (message.link) url.searchParams.set("click", message.link);
  if (message.priority && message.priority !== "default") url.searchParams.set("priority", message.priority);
  try {
    const res = await fetch(url, { method: "POST", body: message.body });
    if (!res.ok) log.warn("ntfy push failed", { status: res.status });
  } catch (error) {
    log.warn("ntfy push failed", { error: String(error) });
  }
}
