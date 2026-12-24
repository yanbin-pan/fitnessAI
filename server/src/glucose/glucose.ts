import { and, asc, eq, gte, lte } from "drizzle-orm";
import { readings } from "../db/health-schema.ts";
import type { Sql } from "../db/types.ts";
import { markerFood } from "../health/food.ts";
import { consentedAt, listDocuments, listFacts, markerTrends } from "../health/records.ts";
import { listEntriesBetween } from "../log/entries.ts";
import { addDays, defaultGlucoseUnit, fromMmol, mealGlucose } from "../shared.ts";
import type { DayGlucose, Entry, GlucoseInsights, GlucoseRange, GlucoseReading, GlucoseUnit, Profile, ReadingContext } from "../shared.ts";
import { todayIn } from "../time.ts";

// Blood sugar (2026-12-24 blood glucose ideas, features 1 to 4). Everything here is worked out from the log and the
// Health tab; no model is asked. Readings live in health.db, behind the Health tab's consent.

const FOCUS_CONDITIONS: ReadonlySet<string> = new Set(["prediabetes", "type2_diabetes"]);
const GLUCOSE_MARKERS: ReadonlySet<string> = new Set(["hba1c", "glucose"]);
const WEEK = 7;
const READING_DAYS = 14;

export function glucoseUnit(profile: Profile): GlucoseUnit {
  return profile.about.glucose_unit ?? defaultGlucoseUnit(profile.language);
}

export function glucoseRange(profile: Profile): GlucoseRange | null {
  const { glucose_low: low, glucose_high: high } = profile.about;
  return low !== null && high !== null && low < high ? { low, high } : null;
}

function hasReadings(health: Sql): boolean {
  return Boolean(health.select({ id: readings.id }).from(readings).limit(1).get());
}

/**
 * Whether the blood sugar features show. On and off are the person's; auto shows them once they have agreed to keep
 * health records and something points to it: prediabetes or type 2 diabetes on the Health tab, an HbA1c or glucose
 * result above its range, or a reading typed in the chat.
 */
export function glucoseFocus(health: Sql, profile: Profile): boolean {
  const setting = profile.about.glucose;
  if (setting === "on") return true;
  if (setting === "off" || !consentedAt(health)) return false;
  if (listFacts(health).some((f) => f.status === "active" && f.code !== null && FOCUS_CONDITIONS.has(f.code))) return true;
  const high = listDocuments(health).some((d) => d.observations.some((o) => GLUCOSE_MARKERS.has(o.code) && o.flag === "high"));
  return high || hasReadings(health);
}

type ReadingRow = typeof readings.$inferSelect;
const view = (row: ReadingRow): GlucoseReading => ({
  id: row.id,
  date: row.date,
  taken_at: row.taken_at,
  mmol: row.mmol,
  context: row.context as ReadingContext,
  message_id: row.message_id,
});

/** Readings from `from` to `to` (local dates, both included), oldest first. */
export function listReadings(health: Sql, from: string, to: string): GlucoseReading[] {
  return health
    .select()
    .from(readings)
    .where(and(gte(readings.date, from), lte(readings.date, to)))
    .orderBy(asc(readings.taken_at))
    .all()
    .map(view);
}

export function addReading(health: Sql, reading: GlucoseReading, nowIso: string): void {
  health.insert(readings).values({ ...reading, created_at: nowIso }).run();
}

export function deleteReading(health: Sql, id: string): boolean {
  return health.delete(readings).where(eq(readings.id, id)).run().changes > 0;
}

/** Blood sugar on a day's view; undefined when its features are off and the day has no readings. */
export function dayGlucose(health: Sql, profile: Profile, date: string): DayGlucose | undefined {
  const focus = glucoseFocus(health, profile);
  const day = consentedAt(health) ? listReadings(health, date, date) : [];
  if (!focus && day.length === 0) return undefined;
  return { focus, unit: glucoseUnit(profile), readings: day };
}

/** The food that gives a meal most of its carbs, by name. */
function mainCarb(entry: Entry): string {
  const top = [...entry.foods].sort((a, b) => b.carbs_g - a.carbs_g)[0];
  return top?.name.trim() ?? "";
}

export function glucoseInsights(sql: Sql, health: Sql, profile: Profile, now: Date): GlucoseInsights {
  const today = todayIn(profile.timezone, now);
  const start = addDays(today, 1 - WEEK);
  const before = addDays(start, -WEEK);
  const byDate = new Map<string, Entry[]>();
  for (const { entry } of listEntriesBetween(sql, before, today)) byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry]);
  const mealsBetween = (from: string, to: string) => {
    const out: { entry: Entry; partner: "partner" | "alone"; walked: boolean }[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const day = byDate.get(date) ?? [];
      for (const entry of day) {
        const meal = mealGlucose(entry, day);
        if (meal) out.push({ entry, partner: meal.partner, walked: meal.walked });
      }
    }
    return out;
  };
  const week = mealsBetween(start, today);
  const previous = mealsBetween(before, addDays(start, -1));

  // "Pasta went alone 4 times out of 5": the food behind most lone carb-heavy meals, against all its carb-heavy meals.
  const counts = new Map<string, { name: string; alone: number; all: number }>();
  for (const meal of week) {
    const name = mainCarb(meal.entry);
    if (!name) continue;
    const key = name.toLowerCase();
    const c = counts.get(key) ?? { name, alone: 0, all: 0 };
    c.all += 1;
    if (meal.partner === "alone") c.alone += 1;
    counts.set(key, c);
  }
  const top = [...counts.values()].filter((c) => c.alone >= 2).sort((a, b) => b.alone - a.alone || b.all - a.all)[0];

  const walks = [];
  for (let date = start; date <= today; date = addDays(date, 1)) {
    const day = week.filter((m) => m.entry.date === date);
    walks.push({ date, meals: day.length, walked: day.filter((m) => m.walked).length });
  }

  let marker: GlucoseInsights["marker"] = null;
  if (consentedAt(health)) {
    const trends = markerTrends(listDocuments(health).filter((d) => d.kind === "lab"));
    const trend = trends.find((t) => t.code === "hba1c") ?? trends.find((t) => t.code === "glucose");
    if (trend && trend.points.length > 0) marker = markerFood(sql, trend, today);
  }

  return {
    focus: glucoseFocus(health, profile),
    unit: glucoseUnit(profile),
    range: glucoseRange(profile),
    period_start: start,
    period_end: today,
    meals: week.map((m) => ({ date: m.entry.date, name: mainCarb(m.entry), partner: m.partner, walked: m.walked })),
    previous: {
      meals: previous.length,
      partnered: previous.filter((m) => m.partner === "partner").length,
      walked: previous.filter((m) => m.walked).length,
    },
    alone_most: top ? { name: top.name, times: top.alone, of: top.all } : null,
    walks,
    marker,
    readings: consentedAt(health) ? listReadings(health, addDays(today, 1 - READING_DAYS), today) : [],
  };
}

/** What the coach sees of blood sugar in each message's context, when its features are on. */
export interface GlucoseContext {
  unit: string;
  target_range?: string;
  readings_14d: { when: string; value: number; context: ReadingContext }[];
  carb_heavy_meals_7d: { meals: number; with_partner: number; walked_after: number };
}

export function glucoseContext(sql: Sql, health: Sql, profile: Profile, now: Date, localStamp: (iso: string) => string): GlucoseContext | null {
  if (!glucoseFocus(health, profile)) return null;
  const unit = glucoseUnit(profile);
  const today = todayIn(profile.timezone, now);
  const range = glucoseRange(profile);
  const show = (mmol: number) => fromMmol(mmol, unit);
  const insights = glucoseInsights(sql, health, profile, now);
  return {
    unit: unit === "mgdl" ? "mg/dL" : "mmol/L",
    ...(range ? { target_range: `${show(range.low)}-${show(range.high)}, set by the person` } : {}),
    readings_14d: listReadings(health, addDays(today, 1 - READING_DAYS), today).map((r) => ({ when: localStamp(r.taken_at), value: show(r.mmol), context: r.context })),
    carb_heavy_meals_7d: {
      meals: insights.meals.length,
      with_partner: insights.meals.filter((m) => m.partner === "partner").length,
      walked_after: insights.meals.filter((m) => m.walked).length,
    },
  };
}
