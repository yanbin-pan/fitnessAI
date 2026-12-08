import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql as rawSql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { entries, exerciseItems, exerciseMuscles, foodItemGroups, foodItems } from "../db/schema.ts";
import type { Sql } from "../db/types.ts";
import { FOOD_GROUPS, MUSCLES } from "../shared.ts";
import type {
  Activity, Drink, Entry, EntrySource, ExerciseCategory, ExerciseItem, FoodGroup, FoodItem, MicroAmount, Muscle, MuscleRole,
} from "../shared.ts";

export interface FoodItemData {
  name: string;
  quantity: string;
  grams: number | null;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  saturated_fat_g: number;
  sugars_g: number;
  salt_g: number;
  fluid_ml: number;
  alcohol_units: number;
  drink: Drink | null;
  assumption: string;
  saved_food_id: string | null;
  groups: { group: FoodGroup; portions: number }[];
  micros: MicroAmount[] | null;
  added_sugars_g: number | null;
}

export interface ExerciseItemData {
  name: string;
  category: ExerciseCategory;
  activity: Activity;
  duration_min: number | null;
  sets: number | null;
  reps: number | null;
  weight_kg: number | null;
  distance_km: number | null;
  avg_hr: number | null;
  met: number | null;
  kcal: number;
  kcal_measured: boolean;
  assumption: string;
  muscles: { muscle: Muscle; role: MuscleRole }[];
}

export interface NewEntry {
  id: string;
  date: string;
  logged_at: string;
  source: EntrySource;
  message_id: string | null;
  /** The regular a tap logged, if one did. */
  regular_key?: string | null;
  foods: FoodItemData[];
  exercises: ExerciseItemData[];
}

/** An entry as it was before a reply changed it: what Undo puts back, unless it has been changed again since. */
export interface EntryBefore {
  entry_id: string;
  foods: FoodItemData[];
  exercises: ExerciseItemData[];
  edited: boolean;
  /** The entry's updated_at just after the reply changed it. */
  changed_at: string;
  /** When a merge moved the entry's time: its time before (2026-12-08 merging). */
  logged_at?: string;
  /** The entries a merge folded into this one, as they were: Undo brings them back (2026-12-08 merging). */
  merged?: MergedEntry[];
}

/** An entry a merge folded into another: kept as a tombstone pointing at it, its items held here for Undo. */
export interface MergedEntry {
  entry_id: string;
  foods: FoodItemData[];
  exercises: ExerciseItemData[];
  edited: boolean;
}

/** An entry's items as they would be stored again: what pasting a copy duplicates, nutrition and all. */
export function itemsOf(entry: Entry): { foods: FoodItemData[]; exercises: ExerciseItemData[] } {
  return {
    foods: entry.foods.map(({ id: _id, position: _position, ...food }) => food),
    exercises: entry.exercises.map(({ id: _id, position: _position, ...exercise }) => exercise),
  };
}

/** One row per food group: repeats are summed and empty portions dropped. */
export function normalizeGroups(groups: FoodItemData["groups"]): FoodItemData["groups"] {
  const totals = new Map<FoodGroup, number>();
  for (const g of groups) totals.set(g.group, (totals.get(g.group) ?? 0) + g.portions);
  return [...totals].filter(([, portions]) => portions > 0).map(([group, portions]) => ({ group, portions }));
}

/** One row per muscle; if a muscle is listed twice, primary wins. */
export function normalizeMuscles(muscles: ExerciseItemData["muscles"]): ExerciseItemData["muscles"] {
  const roles = new Map<Muscle, MuscleRole>();
  for (const m of muscles) if (roles.get(m.muscle) !== "primary") roles.set(m.muscle, m.role);
  return [...roles].map(([muscle, role]) => ({ muscle, role }));
}

function insertItems(sql: Sql, entryId: string, foods: FoodItemData[], exercises: ExerciseItemData[]): void {
  foods.forEach(({ groups, ...food }, position) => {
    const id = randomUUID();
    sql.insert(foodItems).values({ ...food, id, entry_id: entryId, position }).run();
    for (const g of normalizeGroups(groups)) {
      sql.insert(foodItemGroups).values({ food_item_id: id, food_group: g.group, portions: g.portions }).run();
    }
  });
  exercises.forEach(({ muscles, ...exercise }, position) => {
    const id = randomUUID();
    sql.insert(exerciseItems).values({ ...exercise, id, entry_id: entryId, position }).run();
    for (const m of normalizeMuscles(muscles)) {
      sql.insert(exerciseMuscles).values({ exercise_item_id: id, muscle: m.muscle, role: m.role }).run();
    }
  });
}

/** Inserts an entry with its items, all or nothing (a savepoint inside a caller's transaction). */
export function insertEntry(sql: Sql, entry: NewEntry, nowIso: string): void {
  const { foods, exercises, ...columns } = entry;
  sql.transaction((tx) => {
    tx.insert(entries).values({ ...columns, edited: false, created_at: nowIso, updated_at: nowIso }).run();
    insertItems(tx, entry.id, foods, exercises);
  });
}

/** Swaps all of a live entry's items for new ones and marks it edited, all or nothing. */
export function replaceEntryItems(
  sql: Sql, entryId: string, foods: FoodItemData[], exercises: ExerciseItemData[], nowIso: string,
): boolean {
  return sql.transaction((tx) => {
    const existing = tx
      .select({ id: entries.id })
      .from(entries)
      .where(and(eq(entries.id, entryId), isNull(entries.deleted_at)))
      .get();
    if (!existing) return false;
    tx.delete(foodItems).where(eq(foodItems.entry_id, entryId)).run();
    tx.delete(exerciseItems).where(eq(exerciseItems.entry_id, entryId)).run();
    insertItems(tx, entryId, foods, exercises);
    // A merge by hand can no longer be undone once its card changes.
    tx.update(entries).set({ edited: true, updated_at: nowIso, merge_undo: null }).where(eq(entries.id, entryId)).run();
    return true;
  });
}

/** Puts back an entry as it was before a reply changed it; false when it is gone or has been changed again since. */
export function restoreEntry(sql: Sql, before: EntryBefore, nowIso: string): boolean {
  return sql.transaction((tx) => {
    const row = tx
      .select({ updated_at: entries.updated_at })
      .from(entries)
      .where(and(eq(entries.id, before.entry_id), isNull(entries.deleted_at)))
      .get();
    if (!row || row.updated_at !== before.changed_at) return false;
    replaceEntryItems(tx, before.entry_id, before.foods, before.exercises, nowIso);
    tx.update(entries)
      .set({ edited: before.edited, ...(before.logged_at ? { logged_at: before.logged_at } : {}) })
      .where(eq(entries.id, before.entry_id))
      .run();
    // The entries a merge folded in come back as they were, in their own place.
    for (const merged of before.merged ?? []) {
      const revived = tx
        .update(entries)
        .set({ deleted_at: null, merged_into_entry_id: null, edited: merged.edited, updated_at: nowIso })
        .where(and(eq(entries.id, merged.entry_id), eq(entries.merged_into_entry_id, before.entry_id)))
        .run().changes;
      if (revived > 0) insertItems(tx, merged.entry_id, merged.foods, merged.exercises);
    }
    return true;
  });
}

/**
 * Merges entries into one card (2026-12-08): the earliest keeps its id and takes every item, in time order, and the
 * others become tombstones that point at it (merged_into_entry_id), so the chat can tell a merge from a delete. Returns
 * what Undo needs to put them all back, or null when fewer than two of them are live or they are on different days.
 */
export function mergeEntries(sql: Sql, ids: readonly string[], nowIso: string): EntryBefore | null {
  return sql.transaction((tx) => {
    const unique = [...new Set(ids)];
    const list = unique
      .map((id) => getEntry(tx, id))
      .filter((entry): entry is Entry => entry !== null)
      .sort((a, b) => a.logged_at.localeCompare(b.logged_at));
    if (list.length < 2 || list.length !== unique.length) return null;
    if (list.some((entry) => entry.date !== list[0].date)) return null;
    const [target, ...rest] = list;
    const items = list.map(itemsOf);
    replaceEntryItems(tx, target.id, items.flatMap((i) => i.foods), items.flatMap((i) => i.exercises), nowIso);
    for (const entry of rest) {
      tx.delete(foodItems).where(eq(foodItems.entry_id, entry.id)).run();
      tx.delete(exerciseItems).where(eq(exerciseItems.entry_id, entry.id)).run();
      tx.update(entries).set({ deleted_at: nowIso, merged_into_entry_id: target.id, updated_at: nowIso }).where(eq(entries.id, entry.id)).run();
    }
    // Entries already folded into one of these now point at the merged card.
    tx.update(entries).set({ merged_into_entry_id: target.id }).where(inArray(entries.merged_into_entry_id, rest.map((e) => e.id))).run();
    return {
      entry_id: target.id,
      ...items[0],
      edited: target.edited,
      changed_at: nowIso,
      logged_at: target.logged_at,
      merged: rest.map((entry, i) => ({ entry_id: entry.id, ...items[i + 1], edited: entry.edited })),
    };
  });
}

/** Of these ids, the ones merged into another entry (tombstones with merged_into_entry_id). */
export function mergedAway(sql: Sql, ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  return sql
    .select({ id: entries.id })
    .from(entries)
    .where(and(inArray(entries.id, [...ids]), isNotNull(entries.merged_into_entry_id), isNotNull(entries.deleted_at)))
    .all()
    .map((row) => row.id);
}

/**
 * Items, groups and muscles go with it (ON DELETE CASCADE). From milestone 3,
 * apple_health entries must be tombstoned (deleted_at) instead (spec §5, §12).
 */
export function deleteEntry(sql: Sql, entryId: string): boolean {
  return sql.delete(entries).where(eq(entries.id, entryId)).run().changes > 0;
}

export function getEntry(sql: Sql, id: string): Entry | null {
  const rows = sql.select().from(entries).where(and(eq(entries.id, id), isNull(entries.deleted_at))).all();
  return hydrate(sql, rows)[0] ?? null;
}

export function listEntries(sql: Sql, date: string): Entry[] {
  const rows = sql
    .select()
    .from(entries)
    .where(and(eq(entries.date, date), isNull(entries.deleted_at)))
    // rowid breaks ties in insertion order, so equal timestamps still sort the same way every time.
    .orderBy(asc(entries.logged_at), asc(entries.created_at), asc(rawSql`rowid`))
    .all();
  return hydrate(sql, rows);
}

/** Every live entry dated from `from` to `to`, oldest first, with the regular a tap logged it as. */
export function listEntriesBetween(sql: Sql, from: string, to: string): { entry: Entry; regular_key: string | null }[] {
  const rows = sql
    .select()
    .from(entries)
    .where(and(gte(entries.date, from), lte(entries.date, to), isNull(entries.deleted_at)))
    .orderBy(asc(entries.logged_at), asc(entries.created_at), asc(rawSql`rowid`))
    .all();
  const hydrated = hydrate(sql, rows);
  return rows.map((row, i) => ({ entry: hydrated[i], regular_key: row.regular_key }));
}

const groupRank = (group: FoodGroup) => FOOD_GROUPS.indexOf(group);
const muscleRank = (muscle: Muscle) => MUSCLES.indexOf(muscle);

function hydrate(sql: Sql, rows: (typeof entries.$inferSelect)[]): Entry[] {
  if (rows.length === 0) return [];
  const entryIds = rows.map((r) => r.id);
  const foods = sql.select().from(foodItems).where(inArray(foodItems.entry_id, entryIds)).orderBy(asc(foodItems.position)).all();
  const exercises = sql.select().from(exerciseItems).where(inArray(exerciseItems.entry_id, entryIds)).orderBy(asc(exerciseItems.position)).all();
  const groups = foods.length === 0 ? [] : sql.select().from(foodItemGroups).where(inArray(foodItemGroups.food_item_id, foods.map((f) => f.id))).all();
  const muscles = exercises.length === 0 ? [] : sql.select().from(exerciseMuscles).where(inArray(exerciseMuscles.exercise_item_id, exercises.map((x) => x.id))).all();

  return rows.map((row) => ({
    id: row.id,
    date: row.date,
    logged_at: row.logged_at,
    source: row.source as EntrySource,
    message_id: row.message_id,
    edited: row.edited,
    foods: foods
      .filter((f) => f.entry_id === row.id)
      .map(({ entry_id: _entryId, ...food }): FoodItem => ({
        ...food,
        drink: (food.drink as Drink | null) ?? null,
        micros: (food.micros as MicroAmount[] | null) ?? null,
        groups: groups
          .filter((g) => g.food_item_id === food.id)
          .map((g) => ({ group: g.food_group as FoodGroup, portions: g.portions }))
          .sort((a, b) => groupRank(a.group) - groupRank(b.group)),
      })),
    exercises: exercises
      .filter((x) => x.entry_id === row.id)
      .map(({ entry_id: _entryId, ...exercise }): ExerciseItem => ({
        ...exercise,
        category: exercise.category as ExerciseCategory,
        activity: exercise.activity as Activity,
        muscles: muscles
          .filter((m) => m.exercise_item_id === exercise.id)
          .map((m) => ({ muscle: m.muscle as Muscle, role: m.role as MuscleRole }))
          .sort((a, b) => muscleRank(a.muscle) - muscleRank(b.muscle)),
      })),
  }));
}
