import type { FastifyInstance } from "fastify";
import { forRequest } from "../deps.ts";
import type { AppDeps } from "../deps.ts";
import { ensureWeeklyInsight, insightPayload, insightsHistory, insightsView } from "../insights/insights.ts";
import { insightsOverview } from "../insights/overview.ts";
import { deleteReading, glucoseInsights } from "../glucose/glucose.ts";
import type { GlucoseInsights } from "../shared.ts";
import { insightsWeather } from "../insights/weather.ts";
import { getProfile } from "../profile/profile.ts";
import { todayIn } from "../time.ts";
import { openMeteo } from "../weather/openMeteo.ts";

/** One Open-Meteo client for the process, so its cache is shared. */
const defaultWeather = openMeteo();
const WEATHER_TIMEOUT_MS = 8000;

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

  // Training by weather and the week ahead (2026-12-08 insights weather design), for the place set in Settings.
  // The blood sugar card (2026-12-24 blood glucose ideas): carb partners, walks after meals, HbA1c beside added sugar and
  // the readings typed in the chat. From the log and the Health tab, no model call.
  app.get("/api/insights/glucose", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    return glucoseInsights(deps.db, deps.health, profile, deps.now()) satisfies GlucoseInsights;
  });

  // A reading typed in the chat, taken back (its chip's ×).
  app.delete<{ Params: { id: string } }>("/api/readings/:id", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    return deleteReading(deps.health, req.params.id) ? { ok: true } : reply.code(404).send({ error: "not_found" });
  });

  app.get("/api/insights/weather", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    const place = profile.place;
    if (!place) return { status: "no_place" };
    try {
      const days = await (deps.weather ?? defaultWeather).days(place, AbortSignal.timeout(WEATHER_TIMEOUT_MS));
      return insightsWeather(deps.db, place, todayIn(profile.timezone, deps.now()), days);
    } catch (err) {
      req.log.warn({ err }, "weather unavailable");
      return { status: "unavailable", place };
    }
  });

  // City search for Settings > Region: a rough place is all the weather needs.
  app.get<{ Querystring: { q?: string; lang?: string } }>("/api/places", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const query = (req.query.q ?? "").trim();
    if (query.length < 2 || query.length > 80) return { places: [] };
    const lang = /^[a-z]{2}$/.test(req.query.lang ?? "") ? (req.query.lang as string) : "en";
    try {
      return { places: await (deps.weather ?? defaultWeather).search(query, lang, AbortSignal.timeout(WEATHER_TIMEOUT_MS)) };
    } catch (err) {
      req.log.warn({ err }, "city search unavailable");
      return reply.code(502).send({ error: "search_unavailable" });
    }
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
