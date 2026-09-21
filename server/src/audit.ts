import { db } from "./db/index.js";
import { auditEvents } from "./db/schema.js";

export async function audit(opts: {
  teamId?: string | null;
  userId?: string | null;
  action: string;
  detail?: Record<string, unknown>;
}): Promise<void> {
  await db.insert(auditEvents).values({
    teamId: opts.teamId ?? null,
    userId: opts.userId ?? null,
    action: opts.action,
    detail: opts.detail ?? {},
  });
}
