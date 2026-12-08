import type { Sql } from "../db/types.ts";
import { listEntriesBetween } from "../log/entries.ts";
import { addDays } from "../shared.ts";
import type { InsightsWeather, Place, TrainingPlan, WeatherAhead, WeatherBucket, WeatherKind, WeatherSky } from "../shared.ts";
import type { WeatherDay } from "../weather/openMeteo.ts";

// Weather on Insights (2026-12-08 insights weather design): training minutes by kind of weather over the last 90 days,
// and a plan for the week ahead from the forecast. Worked out here; no model is asked.

const WINDOW_DAYS = 90;
const MIN_DAYS = 3;
const COLD_C = 5;
const WET_MM = 1;
const KINDS: WeatherKind[] = ["sunny", "cloudy", "rain", "cold"];

const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

export function skyOf(day: WeatherDay): WeatherSky {
  if (SNOW_CODES.has(day.code)) return "snow";
  if (RAIN_CODES.has(day.code) || day.precip_mm >= WET_MM) return "rain";
  return day.code <= 1 ? "sun" : "cloud";
}

export function kindOf(day: WeatherDay): WeatherKind {
  if (day.tmax < COLD_C) return "cold";
  const sky = skyOf(day);
  return sky === "rain" || sky === "snow" ? "rain" : sky === "sun" ? "sunny" : "cloudy";
}

const mean = (values: number[]) => (values.length ? values.reduce((t, v) => t + v, 0) / values.length : 0);

/** How good a day looks for training outdoors: dry and mild is best. Null when it is wet or too cold or hot. */
function outdoorScore(day: WeatherDay): number | null {
  const sky = skyOf(day);
  if (sky === "rain" || sky === "snow" || day.tmax < COLD_C || day.tmax > 28) return null;
  return -Math.abs(day.tmax - 14) + (sky === "sun" ? 2 : 0);
}

/** Training days for the person's usual number of sessions, outdoors on the best dry days and in the gym on the rest. */
export function planWeek(days: WeatherDay[], sessions: number): { ahead: WeatherAhead[]; best: string | null } {
  const scored = days.map((day) => ({ day, score: outdoorScore(day) }));
  const ranked = [...scored].sort((a, b) => (b.score ?? -99) - (a.score ?? -99));
  // Best days first, but never three training days in a row while another day is free.
  const index = new Map(days.map((d, i) => [d.date, i]));
  const picked = new Set<number>();
  const streak = (i: number) => {
    let run = 1;
    for (let j = i - 1; picked.has(j); j--) run++;
    for (let j = i + 1; picked.has(j); j++) run++;
    return run;
  };
  for (const pass of [true, false]) {
    for (const x of ranked) {
      const i = index.get(x.day.date) ?? -1;
      if (picked.size >= sessions || picked.has(i)) continue;
      if (pass && streak(i) > 2) continue;
      picked.add(i);
    }
  }
  const training = new Set([...picked].map((i) => days[i].date));
  const bestDry = ranked.find((x) => x.score !== null && !training.has(x.day.date));
  const best = ranked[0] && ranked[0].score !== null ? ranked[0].day.date : null;
  const ahead = scored.map(({ day, score }) => {
    const plan: TrainingPlan = training.has(day.date) ? (score !== null ? "run" : "gym") : bestDry?.day.date === day.date ? "walk" : "rest";
    return { date: day.date, sky: skyOf(day), tmax: Math.round(day.tmax), plan };
  });
  return { ahead, best };
}

export function insightsWeather(sql: Sql, place: Place, today: string, weather: WeatherDay[]): InsightsWeather {
  const from = addDays(today, -WINDOW_DAYS);
  const entries = listEntriesBetween(sql, from, addDays(today, -1));
  const logged = new Map<string, number>();
  for (const { entry } of entries) logged.set(entry.date, (logged.get(entry.date) ?? 0) + entry.exercises.reduce((t, e) => t + (e.duration_min ?? 0), 0));

  const past = weather.filter((d) => d.date >= from && d.date < today && logged.has(d.date));
  const byKind = new Map<WeatherKind, number[]>(KINDS.map((k) => [k, []]));
  for (const day of past) byKind.get(kindOf(day))?.push(logged.get(day.date) ?? 0);
  const buckets: WeatherBucket[] = KINDS.map((kind) => {
    const list = byKind.get(kind) ?? [];
    return { kind, days: list.length, minutes: Math.round(mean(list)) };
  });

  const wet = byKind.get("rain") ?? [];
  const dry = [...(byKind.get("sunny") ?? []), ...(byKind.get("cloudy") ?? [])];
  const rain_effect = wet.length >= MIN_DAYS && dry.length >= MIN_DAYS && mean(dry) > 0 ? Math.round((mean(wet) / mean(dry) - 1) * 100) / 100 : null;

  // The usual number of training days a week over the last 4 weeks, at least 2 so the plan always suggests some.
  const recent = [...logged].filter(([date, min]) => date >= addDays(today, -28) && min > 0).length;
  const sessions = Math.min(6, Math.max(2, Math.round(recent / 4)));
  const { ahead, best } = planWeek(weather.filter((d) => d.date >= today).slice(0, 7), sessions);

  return { status: "ready", place, days: past.length, buckets, rain_effect, ahead, best };
}
