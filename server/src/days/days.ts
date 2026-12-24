import { dayGlucose } from "../glucose/glucose.ts";
import { eq } from "drizzle-orm";
import { days } from "../db/schema.ts";
import type { Sql } from "../db/types.ts";
import { getEntry, listEntries, mergedAway } from "../log/entries.ts";
import { listMessages } from "../messages/messages.ts";
import { COMPANION_LOOKBACK_DAYS, addDays, alcoholWeek, companionStatus, daysBetween } from "../shared.ts";
import type { Activity, DaySummary, DayView, Entry, MacroTargets, Profile, Totals } from "../shared.ts";
import { adjustTargets, baselineTargets } from "../targets/targets.ts";
import type { WorkoutSummary } from "../targets/targets.ts";
import { quickItems } from "../regulars/frequent.ts";
import { localTime } from "../time.ts";
import { featuredActivities } from "./featured.ts";
import { signalsFor } from "./signals.ts";

export type DaySnapshot = typeof days.$inferSelect;

/** The targets a day would freeze today. Milestone 2 swaps the weight for the 7-day weigh-in average (spec §7.4). */
export function snapshotValues(profile: Profile, date: string, nowIso: string): DaySnapshot {
  const weight = profile.weight_kg;
  const base = baselineTargets(profile, weight, date);
  return {
    date,
    base_kcal: base.kcal,
    base_protein_g: base.protein_g,
    base_carbs_g: base.carbs_g,
    base_fat_g: base.fat_g,
    base_fibre_g: base.fibre_g,
    add_back_pct: profile.add_back_pct,
    weight_kg_used: weight,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function getDay(sql: Sql, date: string): DaySnapshot | null {
  return sql.select().from(days).where(eq(days.date, date)).get() ?? null;
}

/** Creates the day's snapshot the first time anything touches it; never overwrites (spec §7.5). */
export function ensureDay(sql: Sql, profile: Profile, date: string, nowIso: string): DaySnapshot {
  const existing = getDay(sql, date);
  if (existing) return existing;
  const row = snapshotValues(profile, date, nowIso);
  sql.insert(days).values(row).run();
  return row;
}

/** Re-snapshots a day from the current profile. Only ever used for today. */
export function refreshDay(sql: Sql, profile: Profile, date: string, nowIso: string): void {
  const row = snapshotValues(profile, date, nowIso);
  sql
    .insert(days)
    .values(row)
    .onConflictDoUpdate({
      target: days.date,
      set: {
        base_kcal: row.base_kcal,
        base_protein_g: row.base_protein_g,
        base_carbs_g: row.base_carbs_g,
        base_fat_g: row.base_fat_g,
        base_fibre_g: row.base_fibre_g,
        add_back_pct: row.add_back_pct,
        weight_kg_used: row.weight_kg_used,
        updated_at: nowIso,
      },
    })
    .run();
}

function baseOf(day: DaySnapshot): MacroTargets {
  return { kcal: day.base_kcal, protein_g: day.base_protein_g, carbs_g: day.base_carbs_g, fat_g: day.base_fat_g, fibre_g: day.base_fibre_g };
}

const TOTAL_KEYS = [
  "kcal", "protein_g", "carbs_g", "fat_g", "fibre_g",
  "saturated_fat_g", "sugars_g", "salt_g", "fluid_ml", "alcohol_units",
] as const satisfies readonly (keyof Totals)[];

export function sumTotals(list: Entry[]): Totals {
  const totals: Totals = {
    kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0,
    saturated_fat_g: 0, sugars_g: 0, salt_g: 0, fluid_ml: 0, alcohol_units: 0,
  };
  for (const entry of list) for (const food of entry.foods) for (const key of TOTAL_KEYS) totals[key] += food[key];
  return totals;
}

export function summarizeWorkouts(list: Entry[]): WorkoutSummary {
  let workoutKcal = 0;
  let strengthDay = false;
  for (const entry of list) {
    for (const item of entry.exercises) {
      workoutKcal += item.kcal;
      if (item.category === "strength") strengthDay = true;
    }
  }
  return { workoutKcal, strengthDay };
}

/** Everything the Today screen shows for one date. Reads only. */
/** `health` adds the day's blood sugar (2026-12-24 blood glucose ideas); without it the view has none. */
export function buildDayView(sql: Sql, profile: Profile, date: string, today: string, nowIso: string, starter: readonly Activity[], health?: Sql): DayView {
  const snapshot = getDay(sql, date) ?? snapshotValues(profile, date, nowIso);
  const list = listEntries(sql, date);
  const messages = listMessages(sql, date);
  // A reply can record something for another day ("yesterday I had..."). Its card still belongs to
  // this day's conversation, so the entry travels with it, but it never counts towards this day.
  const onThisDay = new Set(list.map((e) => e.id));
  const linkedIds = [...new Set(messages.flatMap((m) => m.cards.filter((c) => c.type === "entry" && !onThisDay.has(c.id)).map((c) => c.id)))];
  const linked = linkedIds.map((id) => getEntry(sql, id)).filter((e): e is Entry => e !== null);
  const found = new Set(linked.map((e) => e.id));
  const merged = mergedAway(sql, linkedIds.filter((id) => !found.has(id)));
  const t = adjustTargets(baseOf(snapshot), snapshot.add_back_pct, snapshot.weight_kg_used, summarizeWorkouts(list));
  // The 7 days ending on a day, as the nutrient signals: the day's own drinks are part of its week.
  const alcoholOn = (end: string) => alcoholWeek(end, (day) => (day === date ? list : listEntries(sql, day)).flatMap((entry) => entry.foods));
  const alcohol = alcoholOn(date);
  return {
    date,
    today,
    targets: { base: t.base, adjusted: t.adjusted, add_back_kcal: t.addBackKcal, workout_kcal: t.workoutKcal },
    totals: sumTotals(list),
    entries: list,
    linked_entries: linked,
    merged,
    messages,
    featured: featuredActivities(sql, date, starter),
    quick: date === today ? quickNow(sql, today, profile.timezone, nowIso) : [],
    nutrients: signalsFor(sql, profile, date, today),
    // As of today whichever day is open: the companion shows how the person is doing now, the week's drinks included.
    companion: companionStatus(
      daySummaries(sql, profile, addDays(today, -COMPANION_LOOKBACK_DAYS), today, nowIso),
      today,
      (date === today ? alcohol : alcoholOn(today))?.units ?? 0,
    ),
    alcohol,
    ...(health ? glucoseOf(health, profile, date) : {}),
  };
}

function glucoseOf(health: Sql, profile: Profile, date: string): Pick<DayView, "glucose"> {
  const glucose = dayGlucose(health, profile, date);
  return glucose ? { glucose } : {};
}

/** The quick button's items (2026-11-01 frequent items), for the minute the view is built. */
function quickNow(sql: Sql, today: string, timeZone: string, nowIso: string) {
  const [h, m] = localTime(new Date(nowIso), timeZone).split(":").map(Number);
  return quickItems(sql, today, timeZone, h * 60 + m);
}

/** A day's adjusted targets (spec §7): its frozen snapshot, or today's profile for a day never opened, plus its workouts. */
export function adjustedTargets(sql: Sql, profile: Profile, date: string, list: Entry[], nowIso: string): MacroTargets {
  const snapshot = getDay(sql, date) ?? snapshotValues(profile, date, nowIso);
  return adjustTargets(baseOf(snapshot), snapshot.add_back_pct, snapshot.weight_kg_used, summarizeWorkouts(list)).adjusted;
}

/** The calendar's days (spec §12): each day in [from, to] with food logged, its eaten kcal and its adjusted target. */
export function daySummaries(sql: Sql, profile: Profile, from: string, to: string, nowIso: string): DaySummary[] {
  const out: DaySummary[] = [];
  // Counted, not compared: stepping past 9999-12-31 gives "+010000-01", which is no date and sorts below it.
  const count = daysBetween(from, to) + 1;
  for (let i = 0; i < count; i++) {
    const date = addDays(from, i);
    const list = listEntries(sql, date);
    if (!list.some((entry) => entry.foods.length > 0)) continue;
    const snapshot = getDay(sql, date) ?? snapshotValues(profile, date, nowIso);
    const t = adjustTargets(baseOf(snapshot), snapshot.add_back_pct, snapshot.weight_kg_used, summarizeWorkouts(list));
    out.push({ date, kcal: sumTotals(list).kcal, target_kcal: t.adjusted.kcal });
  }
  return out;
}

/** One earlier day as the coach sees it: the day's food totals against its kcal target, or that nothing was logged. */
export interface RecentDay {
  date: string;
  logged: boolean;
  target_kcal: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  sugars_g: number;
  salt_g: number;
}

/** The `count` days before `date`, oldest first, so the coach can see the week the day sits in. */
export function recentDays(sql: Sql, profile: Profile, date: string, nowIso: string, count = 7): RecentDay[] {
  const out: RecentDay[] = [];
  for (let i = count; i >= 1; i--) {
    const day = addDays(date, -i);
    const list = listEntries(sql, day);
    const totals = sumTotals(list);
    out.push({
      date: day,
      logged: list.some((entry) => entry.foods.length > 0),
      target_kcal: adjustedTargets(sql, profile, day, list, nowIso).kcal,
      kcal: totals.kcal,
      protein_g: totals.protein_g,
      carbs_g: totals.carbs_g,
      fat_g: totals.fat_g,
      sugars_g: totals.sugars_g,
      salt_g: totals.salt_g,
    });
  }
  return out;
}
