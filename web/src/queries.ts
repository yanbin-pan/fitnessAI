import { useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { ApiError, api } from "./api.ts";
import { isLive } from "./coach/live.ts";
import type { DaySummaries, DayView, GlucoseInsights, HealthChatView, HealthView, InsightPayload, InsightsHistory, InsightsOverview, InsightsView, InsightsWeather, Place, MarkerFoodView, ProfileView } from "./shared.ts";

export const dayKey = (date: string) => ["day", date] as const;

export function useDay(date: string) {
  return useQuery({
    queryKey: dayKey(date),
    queryFn: () => api<DayView>(`/api/days/${date}`),
    // A message may still be with the coach (for instance after the app was suspended mid-send): look again.
    // One whose stream is open needs no polling; when a stream drops, the day is fetched again and the poll takes over.
    refetchInterval: (query) => (query.state.data?.messages.some((m) => m.status === "pending" && !isLive(m.id)) ? 3000 : false),
  });
}

/** Puts a fresh DayView from a mutation into the cache, under its date and under "today" when it is today. */
export function storeDay(client: QueryClient, view: DayView): void {
  client.setQueryData(dayKey(view.date), view);
  // "today" is an alias. Keep it in step whenever it holds this date, even if the clock has moved
  // on since (a reply that lands just after midnight belongs to the day it was sent on).
  const alias = client.getQueryData<DayView>(dayKey("today"));
  if (view.date === view.today || alias?.date === view.date) client.setQueryData(dayKey("today"), view);
}

/** The calendar's six weeks (spec §12); fetched again whenever the calendar opens. */
export function useDaySummaries(from: string, to: string) {
  return useQuery({
    queryKey: ["days", from, to],
    queryFn: () => api<DaySummaries>(`/api/days?from=${from}&to=${to}`),
  });
}

/** The stored profile, or null before one has been saved (404 no_profile). */
export async function loadProfile(): Promise<ProfileView | null> {
  try {
    return await api<ProfileView>("/api/profile");
  } catch (error) {
    if (error instanceof ApiError && error.code === "no_profile") return null;
    throw error;
  }
}

/** The profile, shared by the settings screen and the app's language. */
export function useProfile() {
  return useQuery({ queryKey: ["profile"], queryFn: loadProfile });
}

/**
 * The profile as the app already holds it, without asking the server again: the language provider keeps it loaded
 * for every screen, so Today reads the same copy and follows its updates.
 */
export function useLoadedProfile() {
  return useQuery({ queryKey: ["profile"], queryFn: loadProfile, enabled: false });
}

/** Everything on the Health tab (2026-10-19 health tab design): facts, records, trends and what waits for an OK. */
export function useHealth() {
  return useQuery({ queryKey: ["health"], queryFn: () => api<HealthView>("/api/records") });
}

/** The Health chat (2026-10-19 health tab design §4). */
export function useHealthChat(enabled = true) {
  return useQuery({ queryKey: ["health", "chat"], queryFn: () => api<HealthChatView>("/api/records/chat"), enabled });
}

/** A marker beside the nutrient it relates to in the food log (2026-10-19 health tab design §5). */
export function useMarker(key: string) {
  return useQuery({ queryKey: ["health", "marker", key], queryFn: () => api<MarkerFoodView>(`/api/records/markers/${encodeURIComponent(key)}`) });
}

/** The weekly analysis (2026-10-06 design §3.4). While it is being written, ask again every 10 seconds. */
export function useInsights() {
  return useQuery({
    queryKey: ["insights"],
    queryFn: () => api<InsightsView>("/api/insights"),
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 10_000 : false),
  });
}

/** Every stored report and the weekly averages (2026-11-01 insights history design): read from the server, no model call. */
export function useInsightsHistory(version: string | null) {
  // Keyed by when the newest report was written, so a new week's report brings a fresh list.
  return useQuery({ queryKey: ["insights", "history", version], queryFn: () => api<InsightsHistory>("/api/insights/history"), enabled: version !== null });
}

/** A past week's report; stored reports never change, so it is fetched once. */
export function useInsightReport(week: string | null) {
  return useQuery({
    queryKey: ["insights", "week", week],
    queryFn: () => api<InsightPayload>(`/api/insights/${week}`),
    enabled: week !== null,
    staleTime: Infinity,
  });
}

/** The overview above the reports (2026-12-08 insights overview design): worked out from the log, no model call. */
export function useInsightsOverview() {
  return useQuery({ queryKey: ["insights", "overview"], queryFn: () => api<InsightsOverview>("/api/insights/overview") });
}

/** The blood sugar card (2026-12-24): carb partners, walks after meals, HbA1c beside added sugar, readings. */
export function useGlucoseInsights() {
  return useQuery({ queryKey: ["insights", "glucose"], queryFn: () => api<GlucoseInsights>("/api/insights/glucose") });
}

/** Training by weather and the week ahead, for the place set in Settings. */
export function useInsightsWeather() {
  return useQuery({ queryKey: ["insights", "weather"], queryFn: () => api<InsightsWeather>("/api/insights/weather"), staleTime: 30 * 60 * 1000 });
}

/** Towns matching what was typed in Settings > Region. */
export function usePlaceSearch(query: string, language: string) {
  const q = query.trim();
  return useQuery({
    queryKey: ["places", q, language],
    queryFn: () => api<{ places: Place[] }>(`/api/places?q=${encodeURIComponent(q)}&lang=${language}`),
    enabled: q.length >= 2,
    staleTime: Infinity,
  });
}
