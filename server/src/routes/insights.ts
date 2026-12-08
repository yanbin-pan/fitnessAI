import type { FastifyInstance } from "fastify";
import { forRequest } from "../deps.ts";
import type { AppDeps } from "../deps.ts";
import { ensureWeeklyInsight, insightPayload, insightsHistory, insightsView } from "../insights/insights.ts";
import { insightsOverview } from "../insights/overview.ts";
import { getProfile } from "../profile/profile.ts";

export function registerInsightRoutes(app: FastifyInstance, appDeps: AppDeps): void {
  // The Insights tab (2026-10-06 design §3.4). When this week's analysis is due it starts here, in the background, and
  // the tab asks again until it is ready; the hourly job writes it too, for anyone who doesn't open the tab.
  app.get("/api/insights", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    const dailyCallCap = deps.person.owner ? deps.callCaps.owner : deps.callCaps.guest;
    return insightsView({ sql: deps.db, health: deps.health, profile, ai: deps.ai, now: deps.now(), dailyCallCap }, (insightDeps) => {
      ensureWeeklyInsight(insightDeps).catch((err: unknown) => req.log.error({ err }, "weekly insight failed"));
    });
  });

  // Past reports and weekly averages (2026-11-01 insights history design): read from what is stored and logged, no model call.
  app.get("/api/insights/history", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    return insightsHistory(deps.db, profile, deps.now());
  });

  // The overview above the reports (2026-12-08 insights overview design): the half-year grid, star graph, gains and drinks.
  // Worked out from the log on each request, no model call.
  app.get("/api/insights/overview", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    return insightsOverview(deps.db, profile, deps.now());
  });

  app.get<{ Params: { week: string } }>("/api/insights/:week", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.week)) return reply.code(400).send({ error: "invalid_week" });
    const found = insightPayload(deps.db, profile, req.params.week, deps.now());
    if (!found) return reply.code(404).send({ error: "not_found" });
    return found;
  });
}
