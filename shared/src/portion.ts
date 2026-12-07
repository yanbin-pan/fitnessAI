import type { ExerciseItemInput, FoodItemInput } from "./schemas.ts";

// Portions for quick logging (2026-12-07 inspect frequent items): hold an item to see what is in it, pick a portion,
// then log. A portion scales the amounts and keeps the item names, so they stay in the language they were saved in.

/** The portions offered, as multiples of the saved item. */
export const PORTIONS = [0.5, 0.75, 1, 1.5, 2] as const;
export const MIN_PORTION = 0.25;
export const MAX_PORTION = 4;

/** "½", "¾", "1½" and so on; plain decimals for anything else. */
export function portionLabel(scale: number): string {
  const whole = Math.floor(scale);
  const part = Math.round((scale - whole) * 100) / 100;
  const fraction = part === 0.5 ? "½" : part === 0.25 ? "¼" : part === 0.75 ? "¾" : part === 0 ? "" : null;
  if (fraction === null) return String(Math.round(scale * 100) / 100);
  return `${whole > 0 ? whole : ""}${fraction}` || "0";
}

const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;

/** A food at `scale` times its saved portion; the quantity says so ("½ × 1 bowl"). */
export function scaleFood(food: FoodItemInput, scale: number): FoodItemInput {
  if (scale === 1) return food;
  const s = (value: number) => round(value * scale);
  return {
    ...food,
    quantity: food.quantity ? `${portionLabel(scale)} × ${food.quantity}`.slice(0, 200) : `${portionLabel(scale)} ×`,
    grams: food.grams === null ? null : round(food.grams * scale, 0),
    kcal: round(food.kcal * scale, 0),
    protein_g: s(food.protein_g),
    carbs_g: s(food.carbs_g),
    fat_g: s(food.fat_g),
    fibre_g: s(food.fibre_g),
    saturated_fat_g: s(food.saturated_fat_g),
    sugars_g: s(food.sugars_g),
    added_sugars_g: food.added_sugars_g === null ? null : s(food.added_sugars_g),
    salt_g: round(food.salt_g * scale, 2),
    fluid_ml: round(food.fluid_ml * scale, 0),
    alcohol_units: round(food.alcohol_units * scale, 2),
    groups: food.groups.map((g) => ({ ...g, portions: round(g.portions * scale, 2) })).filter((g) => g.portions > 0),
    micros: food.micros === null ? null : food.micros.map((m) => ({ ...m, amount: round(m.amount * scale, 3) })),
  };
}

/** An activity at `scale` times its saved length: duration, distance and kcal scale; sets, reps and weights do not. */
export function scaleExercise(exercise: ExerciseItemInput, scale: number): ExerciseItemInput {
  if (scale === 1) return exercise;
  return {
    ...exercise,
    duration_min: exercise.duration_min === null ? null : Math.max(1, Math.round(exercise.duration_min * scale)),
    distance_km: exercise.distance_km === null ? null : round(exercise.distance_km * scale, 2) || null,
    kcal: exercise.kcal === null ? null : round(exercise.kcal * scale, 0),
  };
}
