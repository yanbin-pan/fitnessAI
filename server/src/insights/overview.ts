import { adjustedTargets } from "../days/days.ts";
import type { Sql } from "../db/types.ts";
import { listEntriesBetween } from "../log/entries.ts";
import { SATURATED_FAT_MAX_G, addDays } from "../shared.ts";
import type { DrinksEffect, Entry, FoodGroup, InsightsOverview, OverviewDay, Profile, ShapeAxes } from "../shared.ts";
import { todayIn } from "../time.ts";
import { weeklySeries } from "./stats.ts";

// The Insights overview (2026-12-08 insights overview design): the half-year grid, the star graph, the gains quadrant and
// the day after drinking. All of it is worked out here from the log; no model is asked.

const GRID_WEEKS = 26;
const SUGARS_REFERENCE_G = 90;
const PLANT_GROUPS: ReadonlySet<FoodGroup> = new Set(["vegetables", "fruit", "legumes", "wholegrains", "nuts_seeds"]);
const PLANTS_WEEK = 30;
const TRAINING_MIN_WEEK = 150;
const MIN_DAY_AFTERS = 3;

const round1 = (n: number) => Math.round(n * 10) / 10;
const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

interface DayFacts {
  day: OverviewDay;
  foodLogged: boolean;
  sugars_g: number;
  plantNames: Set<string>;
  targets: { kcal: number; protein_g: number; fibre_g: number } | null;
}

function dayFacts(sql: Sql, profile: Profile, date: string, list: Entry[], nowIso: string): DayFacts {
  const foods = list.flatMap((e) => e.foods);
  const sum = { kcal: 0, protein_g: 0, fibre_g: 0, sugars_g: 0, saturated_fat_g: 0, alcohol_units: 0 };
  const plantNames = new Set<string>();
  for (const food of foods) {
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += food[key];
    if (food.groups.some((g) => PLANT_GROUPS.has(g.group))) plantNames.add(food.name.trim().toLowerCase());
  }
  const trainingMin = list.reduce((total, e) => total + e.exercises.reduce((t, x) => t + (x.duration_min ?? 0), 0), 0);
  const trained = list.some((e) => e.exercises.length > 0);
  const foodLogged = foods.length > 0;
  const targets = foodLogged ? adjustedTargets(sql, profile, date, list, nowIso) : null;
  let score: number | null = null;
  if (list.length > 0) {
    const checks = targets
      ? [
          targets.kcal > 0 && Math.abs(sum.kcal - targets.kcal) / targets.kcal <= 0.1,
          targets.protein_g > 0 && sum.protein_g >= 0.9 * targets.protein_g,
          targets.fibre_g > 0 && sum.fibre_g >= 0.9 * targets.fibre_g,
          sum.sugars_g <= SUGARS_REFERENCE_G && sum.saturated_fat_g <= SATURATED_FAT_MAX_G[profile.sex],
        ]
      : [];
    score = checks.filter(Boolean).length + (trained ? 1 : 0);
  }
  return {
    day: {
      date,
      logged: list.length > 0,
      kcal: Math.round(sum.kcal),
      protein_g: Math.round(sum.protein_g),
      fibre_g: round1(sum.fibre_g),
      plants: plantNames.size,
      training_min: Math.round(trainingMin),
      alcohol_units: round1(sum.alcohol_units),
      score,
    },
    foodLogged,
    sugars_g: sum.sugars_g,
    plantNames,
    targets: targets ? { kcal: targets.kcal, protein_g: targets.protein_g, fibre_g: targets.fibre_g } : null,
  };
}

/** The star graph's six shares over a run of days, or null when none of them had food logged. */
function axesOf(facts: DayFacts[]): ShapeAxes | null {
  const food = facts.filter((f) => f.foodLogged && f.targets);
  if (food.length === 0) return null;
  const ratio = (key: "kcal" | "protein_g" | "fibre_g") => {
    const target = food.reduce((t, f) => t + (f.targets?.[key] ?? 0), 0);
    return target > 0 ? round2(food.reduce((t, f) => t + f.day[key], 0) / target) : 0;
  };
  const plants = new Set(facts.flatMap((f) => [...f.plantNames])).size;
  const minutes = facts.reduce((t, f) => t + f.day.training_min, 0);
  return {
    kcal: ratio("kcal"),
    protein: ratio("protein_g"),
    fibre: ratio("fibre_g"),
    plants: round2(plants / PLANTS_WEEK),
    training: round2(minutes / TRAINING_MIN_WEEK),
    dry: round2(food.filter((f) => f.day.alcohol_units === 0).length / food.length),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** How far a shape is from target on average, as the web app's balance score does: lower is better. */
function offTarget(axes: ShapeAxes): number {
  const values = Object.values(axes);
  return values.reduce((t, v) => t + Math.abs(1 - Math.min(v, 1.3)), 0) / values.length;
}

function mean(values: number[]): number {
  return values.length > 0 ? round1(values.reduce((t, v) => t + v, 0) / values.length) : 0;
}

function drinksEffect(facts: DayFacts[]): DrinksEffect | null {
  const after: DayFacts[] = [];
  const usual: DayFacts[] = [];
  for (let i = 1; i < facts.length; i++) {
    const today = facts[i];
    const before = facts[i - 1];
    if (!today.foodLogged || !before.foodLogged) continue;
    (before.day.alcohol_units > 0 ? after : usual).push(today);
  }
  if (after.length < MIN_DAY_AFTERS || usual.length < MIN_DAY_AFTERS) return null;
  const summary = (list: DayFacts[]) => ({
    kcal: Math.round(mean(list.map((f) => f.day.kcal))),
    sugars_g: mean(list.map((f) => f.sugars_g)),
    protein_g: mean(list.map((f) => f.day.protein_g)),
    training_min: mean(list.map((f) => f.day.training_min)),
  });
  return { day_afters: after.length, other_days: usual.length, after: summary(after), usual: summary(usual) };
}

export function insightsOverview(sql: Sql, profile: Profile, now: Date): InsightsOverview {
  const nowIso = now.toISOString();
  const today = todayIn(profile.timezone, now);
  const start = addDays(mondayOf(today), -7 * (GRID_WEEKS - 1));
  // The day before the grid too, so its first day can count as a day after drinking.
  const byDate = new Map<string, Entry[]>();
  for (const { entry } of listEntriesBetween(sql, addDays(start, -1), today)) byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry]);
  const facts: DayFacts[] = [];
  for (let date = addDays(start, -1); date <= today; date = addDays(date, 1)) facts.push(dayFacts(sql, profile, date, byDate.get(date) ?? [], nowIso));
  const grid = facts.slice(1);

  let streak = 0;
  for (let i = grid.length - 1; i >= 0; i--) {
    if (grid[i].day.logged) streak++;
    else if (i === grid.length - 1) continue; // Today may not be logged yet.
    else break;
  }

  // The star graph: the last 7 finished days, the 4 weeks before them, and the best of the 12 weeks they end.
  const yesterday = grid.length - 2;
  const windowAt = (end: number) => (end - 6 >= 0 ? grid.slice(end - 6, end + 1) : null);
  const thisWeek = windowAt(yesterday);
  const week = thisWeek ? axesOf(thisWeek) : null;
  let shape: InsightsOverview["shape"] = null;
  if (thisWeek && week) {
    const before = [1, 2, 3, 4].map((k) => windowAt(yesterday - 7 * k)).map((w) => (w ? axesOf(w) : null)).filter((a): a is ShapeAxes => a !== null);
    const average = before.length > 0
      ? (Object.fromEntries((Object.keys(week) as (keyof ShapeAxes)[]).map((key) => [key, round2(before.reduce((t, a) => t + a[key], 0) / before.length)])) as unknown as ShapeAxes)
      : null;
    let best: { axes: ShapeAxes; start: string } | null = null;
    for (let k = 1; k < 12; k++) {
      const w = windowAt(yesterday - 7 * k);
      const axes = w ? axesOf(w) : null;
      if (w && axes && (best === null || offTarget(axes) < offTarget(best.axes))) best = { axes, start: w[0].day.date };
    }
    shape = { period_start: thisWeek[0].day.date, period_end: thisWeek[6].day.date, week, average, best: best?.axes ?? null, best_start: best?.start ?? null };
  }

  const gains = weeklySeries(sql, profile, today, nowIso, 12)
    .filter((w) => w.food_days > 0)
    .map((w) => ({ week_start: w.week_start, protein_g_per_kg: w.protein_g_per_kg, minutes: w.minutes }));

  return {
    days: grid.map((f) => f.day),
    logged_days: grid.filter((f) => f.day.logged).length,
    streak,
    shape,
    gains,
    drinks: drinksEffect(facts),
  };
}
