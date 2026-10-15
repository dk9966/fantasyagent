import { Hono } from "hono";
import type { AppEnv } from "../auth/session.js";
import { latestForecasts } from "../forecast/service.js";
import { enqueueJob } from "../jobs/queue.js";

export const forecastRoutes = new Hono<AppEnv>();

forecastRoutes.get("/forecast", async (c) => {
  const latest = await latestForecasts();
  return c.json(latest ?? { season: null, asOf: null, fittedOn: [], players: [] });
});

/** A refresh runs a search per player before the opener, so it is queued rather than awaited. */
forecastRoutes.post("/forecast/refresh", async (c) => {
  const jobId = await enqueueJob({ kind: "forecast_refresh", teamId: null });
  return c.json({ queued: true, jobId }, 202);
});
