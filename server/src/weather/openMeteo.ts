import type { Place } from "../shared.ts";

// Open-Meteo (https://open-meteo.com), CC BY 4.0, no key. One forecast call a place holds the last 92 days and the next
// 7, so a person costs at most one call every few hours; city search runs only while typing in Settings.

/** One day of weather at a place, in the place's own calendar. */
export interface WeatherDay {
  date: string;
  /** WMO weather code. */
  code: number;
  tmax: number;
  precip_mm: number;
}

export interface WeatherSource {
  /** Towns matching what was typed, best first; empty when none. Throws when Open-Meteo can't be reached. */
  search(query: string, language: string, signal: AbortSignal): Promise<Place[]>;
  /** The past 92 days and the next 7 at a place. Throws when Open-Meteo can't be reached. */
  days(place: Place, signal: AbortSignal): Promise<WeatherDay[]>;
}

const USER_AGENT = "Zabaione/1.0 (https://zabaione.app)";
const CACHE_MS = 3 * 60 * 60 * 1000;

async function getJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal });
  if (!response.ok) throw new Error(`Open-Meteo answered ${response.status}`);
  return response.json();
}

export function parsePlaces(body: unknown): Place[] {
  const results = (body as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((r) => {
    const x = r as Record<string, unknown>;
    if (typeof x.name !== "string" || typeof x.latitude !== "number" || typeof x.longitude !== "number") return [];
    const region = [x.admin1, x.country].filter((v): v is string => typeof v === "string" && v.length > 0);
    return [{ name: x.name, country: region.join(", ").slice(0, 80), latitude: x.latitude, longitude: x.longitude }];
  });
}

export function parseDays(body: unknown): WeatherDay[] {
  const daily = (body as { daily?: Record<string, unknown[]> } | null)?.daily;
  if (!daily || !Array.isArray(daily.time)) return [];
  return daily.time.flatMap((date, i) => {
    const code = daily.weather_code?.[i];
    const tmax = daily.temperature_2m_max?.[i];
    const precip = daily.precipitation_sum?.[i];
    if (typeof date !== "string" || typeof code !== "number" || typeof tmax !== "number") return [];
    return [{ date, code, tmax, precip_mm: typeof precip === "number" ? precip : 0 }];
  });
}

/** Open-Meteo, with each place's days kept for a few hours. */
export function openMeteo(now: () => number = Date.now): WeatherSource {
  const cache = new Map<string, { at: number; days: WeatherDay[] }>();
  return {
    async search(query, language, signal) {
      const params = new URLSearchParams({ name: query, count: "5", language, format: "json" });
      return parsePlaces(await getJson(`https://geocoding-api.open-meteo.com/v1/search?${params}`, signal));
    },
    async days(place, signal) {
      const lat = place.latitude.toFixed(2);
      const lon = place.longitude.toFixed(2);
      const key = `${lat},${lon}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at < CACHE_MS) return hit.days;
      const params = new URLSearchParams({
        latitude: lat, longitude: lon, daily: "weather_code,temperature_2m_max,precipitation_sum",
        past_days: "92", forecast_days: "7", timezone: "auto",
      });
      const days = parseDays(await getJson(`https://api.open-meteo.com/v1/forecast?${params}`, signal));
      cache.set(key, { at: now(), days });
      return days;
    },
  };
}
