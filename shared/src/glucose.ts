import type { Entry } from "./api.ts";
import type { MarkerFoodView } from "./health.ts";

// Blood sugar (2026-12-24 blood glucose ideas, features 1 to 4): carb partners on meals, walks after meals, the HbA1c
// timeline beside added sugar, and finger-prick readings typed in the chat. Habits only, never treatment: nothing here
// judges a reading, predicts one or alarms. A target range is drawn only when the person set one.

/** A meal with at least this many grams of carbohydrate is carb-heavy. */
export const CARB_HEAVY_G = 40;
/** A carb-heavy meal has a partner when it brings this much protein, fibre or vegetables and pulses with it. */
export const PARTNER_PROTEIN_G = 15;
export const PARTNER_FIBRE_G = 5;
export const PARTNER_VEG_PORTIONS = 1;
/** An activity that starts within this many minutes after a meal counts as a walk after it. */
export const WALK_WINDOW_MIN = 90;
/** The walk tip comes this long after a carb-heavy meal, and no later than this. */
export const WALK_TIP_FROM_MIN = 15;
export const WALK_TIP_UNTIL_MIN = 60;
/** The walk tip only for a meal this carb-heavy, or a carb-heavy one without a partner. */
export const WALK_TIP_CARBS_G = 60;

export type MealPartner = "partner" | "alone";

/** What a carb-heavy meal came with: a partner or not, and whether there was a walk after it. Null for other entries. */
export interface MealGlucose {
  carbs_g: number;
  partner: MealPartner;
  walked: boolean;
}

const carbsOf = (entry: Entry) => entry.foods.reduce((sum, f) => sum + f.carbs_g, 0);

/** Whether an entry is a carb-heavy meal: food (not drinks alone) with CARB_HEAVY_G of carbohydrate or more. */
export function isCarbHeavy(entry: Entry): boolean {
  if (entry.foods.length === 0) return false;
  return carbsOf(entry) >= CARB_HEAVY_G;
}

/** Whether a meal brings enough protein, fibre or vegetables to sit beside its carbs. */
export function hasPartner(entry: Entry): boolean {
  const protein = entry.foods.reduce((sum, f) => sum + f.protein_g, 0);
  const fibre = entry.foods.reduce((sum, f) => sum + f.fibre_g, 0);
  const veg = entry.foods.reduce(
    (sum, f) => sum + f.groups.filter((g) => g.group === "vegetables" || g.group === "legumes").reduce((s, g) => s + g.portions, 0),
    0,
  );
  return protein >= PARTNER_PROTEIN_G || fibre >= PARTNER_FIBRE_G || veg >= PARTNER_VEG_PORTIONS;
}

const minutesBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 60_000;

/** Whether any activity among `entries` started within WALK_WINDOW_MIN after `meal`. */
export function walkedAfter(meal: Entry, entries: readonly Entry[]): boolean {
  return entries.some((e) => {
    if (e.id === meal.id || e.exercises.length === 0) return false;
    const gap = minutesBetween(meal.logged_at, e.logged_at);
    return gap > 0 && gap <= WALK_WINDOW_MIN;
  });
}

/** The meal's carbs, partner and walk; null when the entry is not a carb-heavy meal. `entries` holds the day's others. */
export function mealGlucose(entry: Entry, entries: readonly Entry[]): MealGlucose | null {
  if (!isCarbHeavy(entry)) return null;
  return { carbs_g: Math.round(carbsOf(entry)), partner: hasPartner(entry) ? "partner" : "alone", walked: walkedAfter(entry, entries) };
}

/**
 * The carb-heavy meal a walk tip is for at `now`: eaten WALK_TIP_FROM_MIN to WALK_TIP_UNTIL_MIN ago, big or without a
 * partner, and no activity logged since. The latest such meal, or null.
 */
export function walkTipMeal(entries: readonly Entry[], now: Date): Entry | null {
  const candidates = entries.filter((e) => {
    if (!isCarbHeavy(e)) return false;
    const ago = (now.getTime() - Date.parse(e.logged_at)) / 60_000;
    if (ago < WALK_TIP_FROM_MIN || ago > WALK_TIP_UNTIL_MIN) return false;
    if (carbsOf(e) < WALK_TIP_CARBS_G && hasPartner(e)) return false;
    return !entries.some((x) => x.exercises.length > 0 && Date.parse(x.logged_at) > Date.parse(e.logged_at));
  });
  return candidates.sort((a, b) => b.logged_at.localeCompare(a.logged_at))[0] ?? null;
}

// ---- Readings --------------------------------------------------------------------------------------------------------

/** When a finger-prick reading was taken. */
export const READING_CONTEXTS = ["fasting", "before_meal", "after_meal", "bedtime", "other"] as const;
export type ReadingContext = (typeof READING_CONTEXTS)[number];

/** How a reading is shown: mmol/L (UK and most of northern Europe) or mg/dL (Italy, Spain, France, the US). */
export const GLUCOSE_UNITS = ["mmol", "mgdl"] as const;
export type GlucoseUnit = (typeof GLUCOSE_UNITS)[number];

/** Whether the person sees blood sugar features: auto (when something points to it), always or never. */
export const GLUCOSE_SETTINGS = ["auto", "on", "off"] as const;
export type GlucoseSetting = (typeof GLUCOSE_SETTINGS)[number];

/** mg/dL per mmol/L of glucose. */
export const MGDL_PER_MMOL = 18.016;
/** Readings outside this span (mmol/L) are typing mistakes, not readings. */
export const READING_MIN_MMOL = 1;
export const READING_MAX_MMOL = 35;

export function toMmol(value: number, unit: GlucoseUnit): number {
  return unit === "mgdl" ? value / MGDL_PER_MMOL : value;
}

/** A reading in the person's unit: one decimal in mmol/L, whole numbers in mg/dL. */
export function fromMmol(mmol: number, unit: GlucoseUnit): number {
  return unit === "mgdl" ? Math.round(mmol * MGDL_PER_MMOL) : Math.round(mmol * 10) / 10;
}

/** The unit a language's country mostly uses, until the person picks one. */
export function defaultGlucoseUnit(language: string): GlucoseUnit {
  return ["it", "es", "fr"].includes(language) ? "mgdl" : "mmol";
}

/** One finger-prick reading, kept in health.db. */
export interface GlucoseReading {
  id: string;
  /** The person's local date. */
  date: string;
  taken_at: string;
  mmol: number;
  context: ReadingContext;
  /** The chat message it was typed in; null when added another way. */
  message_id: string | null;
}

/** A target range the person or their care team set, in mmol/L; null when none is set. */
export interface GlucoseRange {
  low: number;
  high: number;
}

/** Blood sugar on a day's view: whether its features show, and the day's readings. */
export interface DayGlucose {
  focus: boolean;
  unit: GlucoseUnit;
  readings: GlucoseReading[];
}

/** One day of the walks strip: carb-heavy meals and how many had a walk after them. */
export interface WalkDay {
  date: string;
  meals: number;
  walked: number;
}

/** GET /api/insights/glucose: the Insights blood sugar card. */
export interface GlucoseInsights {
  focus: boolean;
  unit: GlucoseUnit;
  range: GlucoseRange | null;
  /** The 7 days ending yesterday, and the 7 before them, for the carb partners. */
  period_start: string;
  period_end: string;
  meals: { date: string; name: string; partner: MealPartner; walked: boolean }[];
  previous: { meals: number; partnered: number; walked: number };
  /** The food most often eaten in a carb-heavy meal without a partner this week, with how many times; null when none twice. */
  alone_most: { name: string; times: number; of: number } | null;
  walks: WalkDay[];
  /** HbA1c beside added sugar (or fasting glucose when there is no HbA1c); null without such a blood result. */
  marker: MarkerFoodView | null;
  /** Readings of the last 14 days, oldest first. */
  readings: GlucoseReading[];
}
