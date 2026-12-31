import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { EntryBefore } from "../log/entries.ts";

// Column names are snake_case and match the spec (§5) and the API, so rows map
// onto API objects without renaming. Keep this file free of app imports:
// drizzle-kit loads it on its own.

export const profile = sqliteTable("profile", {
  id: integer().primaryKey(),
  sex: text().notNull(),
  birth_date: text().notNull(),
  height_cm: real().notNull(),
  weight_kg: real().notNull(),
  activity_level: text().notNull(),
  goal: text().notNull(),
  goal_rate_kg_week: real().notNull(),
  body_goal_priority: text().notNull(),
  protein_g_per_kg: real().notNull(),
  fat_pct: real().notNull(),
  fibre_g: real().notNull(),
  add_back_pct: real().notNull(),
  override_kcal: real(),
  override_protein_g: real(),
  override_carbs_g: real(),
  override_fat_g: real(),
  override_fibre_g: real(),
  timezone: text().notNull(),
  units_mass: text().notNull(),
  units_length: text().notNull(),
  context_days: integer().notNull(),
  goal_notes: text().notNull(),
  language: text().notNull().default("en"),
  name: text(),
  name_prompt: text().notNull().default("show"),
  companion: text().notNull().default("zabaione"),
  companion_prompt: text().notNull().default("show"),
  /** Onboarding's answers beyond the body numbers, as JSON (2026-10-20 onboarding and settings design). */
  about: text({ mode: "json" }).notNull().default({}),
  coach_tone: text().notNull().default("balanced"),
  /** Whether the coach keeps memories across days (2026-11-02 memories design). */
  memories: text().notNull().default("on"),
  onboarding: text().notNull().default("show"),
  /** The person's local date of the last change of companion: it can change again 3 months on. */
  companion_changed_at: text(),
  /** Where the weather on Insights comes from, as JSON; null until set (2026-12-08 insights weather design). */
  place: text({ mode: "json" }),
  updated_at: text().notNull(),
});

export const days = sqliteTable("days", {
  date: text().primaryKey(),
  base_kcal: real().notNull(),
  base_protein_g: real().notNull(),
  base_carbs_g: real().notNull(),
  base_fat_g: real().notNull(),
  base_fibre_g: real().notNull(),
  add_back_pct: real().notNull(),
  weight_kg_used: real().notNull(),
  created_at: text().notNull(),
  updated_at: text().notNull(),
});

export const entries = sqliteTable(
  "entries",
  {
    id: text().primaryKey(),
    date: text().notNull(),
    logged_at: text().notNull(),
    source: text().notNull(),
    message_id: text(),
    external_id: text().unique(),
    merged_into_entry_id: text(),
    edited: integer({ mode: "boolean" }).notNull().default(false),
    deleted_at: text(),
    /** Set when a regular was logged with a tap: the entry counts towards that regular whatever its items. */
    regular_key: text(),
    /** After a merge by hand (2026-12-08): what Undo puts back, until the card is changed again. */
    merge_undo: text({ mode: "json" }).$type<EntryBefore>(),
    created_at: text().notNull(),
    updated_at: text().notNull(),
  },
  (t) => [index("entries_date_idx").on(t.date)],
);

export const foodItems = sqliteTable(
  "food_items",
  {
    id: text().primaryKey(),
    entry_id: text().notNull().references(() => entries.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    name: text().notNull(),
    quantity: text().notNull(),
    grams: real(),
    kcal: real().notNull(),
    protein_g: real().notNull(),
    carbs_g: real().notNull(),
    fat_g: real().notNull(),
    fibre_g: real().notNull(),
    saturated_fat_g: real().notNull(),
    sugars_g: real().notNull(),
    salt_g: real().notNull(),
    fluid_ml: real().notNull(),
    alcohol_units: real().notNull(),
    /** beer, wine or cocktail for an alcoholic drink; null for food and drinks without alcohol. */
    drink: text(),
    assumption: text().notNull(),
    saved_food_id: text(),
    /** The coach's estimate of its vitamins and minerals: [{ nutrient, amount }]. Null when nobody estimated them. */
    micros: text({ mode: "json" }).$type<{ nutrient: string; amount: number }[]>(),
    /** Free sugars: added to food, plus juice, honey and syrups. Null for items logged before they were estimated. */
    added_sugars_g: real(),
  },
  (t) => [index("food_items_entry_idx").on(t.entry_id)],
);

export const foodItemGroups = sqliteTable(
  "food_item_groups",
  {
    food_item_id: text().notNull().references(() => foodItems.id, { onDelete: "cascade" }),
    food_group: text().notNull(),
    portions: real().notNull(),
  },
  (t) => [primaryKey({ columns: [t.food_item_id, t.food_group] })],
);

export const exerciseItems = sqliteTable(
  "exercise_items",
  {
    id: text().primaryKey(),
    entry_id: text().notNull().references(() => entries.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    name: text().notNull(),
    category: text().notNull(),
    activity: text().notNull().default("other"),
    duration_min: real(),
    sets: real(),
    reps: real(),
    weight_kg: real(),
    distance_km: real(),
    avg_hr: real(),
    met: real(),
    kcal: real().notNull(),
    kcal_measured: integer({ mode: "boolean" }).notNull().default(false),
    assumption: text().notNull(),
  },
  (t) => [index("exercise_items_entry_idx").on(t.entry_id)],
);

export const exerciseMuscles = sqliteTable(
  "exercise_muscles",
  {
    exercise_item_id: text().notNull().references(() => exerciseItems.id, { onDelete: "cascade" }),
    muscle: text().notNull(),
    role: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.exercise_item_id, t.muscle] })],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text().primaryKey(),
    date: text().notNull(),
    role: text().notNull(),
    text: text().notNull(),
    photo_ids: text({ mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    cards: text({ mode: "json" }).$type<{ type: "entry"; id: string }[]>().notNull(),
    status: text(),
    error_code: text(),
    reply_to: text().unique(),
    /** User messages only: the companion's emoji reaction to it, set with the reply; null for none. */
    reaction: text(),
    /** On a reply: the entries it changed as they were before, for Undo (2026-11-02); null when there are none. */
    undo: text({ mode: "json" }).$type<EntryBefore[]>(),
    sent_at: text(),
    /** User messages only: the barcode of the product whose label is in the photos (2026-12-08); null for none. */
    barcode: text(),
    created_at: text().notNull(),
  },
  (t) => [index("messages_date_idx").on(t.date), index("messages_created_idx").on(t.created_at)],
);

/** One coach thread per day; `system` is frozen at the day's first message (spec §6.2). */
export const coachThreads = sqliteTable("coach_threads", {
  date: text().primaryKey(),
  system: text().notNull(),
  created_at: text().notNull(),
});

/** The exact Claude API turns, replayed append-only. */
export const coachTurns = sqliteTable(
  "coach_turns",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    date: text().notNull(),
    seq: integer().notNull(),
    role: text().notNull(),
    blocks: text({ mode: "json" }).$type<unknown[]>().notNull(),
    message_id: text().notNull(),
    created_at: text().notNull(),
  },
  (t) => [uniqueIndex("coach_turns_date_seq_idx").on(t.date, t.seq)],
);

/** Photos for the coach (spec §6.5). The file is <photoDir>/<id>.jpg or .png; the row and the file go together. */
export const photos = sqliteTable(
  "photos",
  {
    id: text().primaryKey(),
    /** Null until a message claims the photo. */
    message_id: text(),
    media_type: text().notNull(),
    bytes: integer().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    created_at: text().notNull(),
  },
  (t) => [index("photos_message_idx").on(t.message_id), index("photos_created_idx").on(t.created_at)],
);

/**
 * One row per coach run that reached Claude, success or failure: what the daily cap counts (spec §6.4). `date` is the
 * person's local date when the run started; `model` the model that last answered. Kept when its message is deleted.
 */
export const aiUsage = sqliteTable(
  "ai_usage",
  {
    id: text().primaryKey(),
    date: text().notNull(),
    message_id: text().notNull(),
    model: text(),
    calls: integer().notNull(),
    input_tokens: integer().notNull(),
    output_tokens: integer().notNull(),
    cache_read_tokens: integer().notNull(),
    cache_write_tokens: integer().notNull(),
    created_at: text().notNull(),
  },
  (t) => [index("ai_usage_date_idx").on(t.date)],
);


/**
 * What the person changed about a regular (2026-10-06 design §2.3). Regulars themselves are worked out from the
 * entries on every read; this keeps only the edits (a name, the items a tap logs) and removals, by the regular's key.
 */
export const regularOverrides = sqliteTable("regular_overrides", {
  key: text().primaryKey(),
  name: text(),
  foods: text({ mode: "json" }).$type<unknown[]>(),
  exercises: text({ mode: "json" }).$type<unknown[]>(),
  dismissed: integer({ mode: "boolean" }).notNull().default(false),
  updated_at: text().notNull(),
});

/** What the person pinned to log with a tap (2026-11-01 frequent items): a name, the items a tap logs, a part of the day. */
export const frequentItems = sqliteTable("frequent_items", {
  id: text().primaryKey(),
  name: text().notNull(),
  foods: text({ mode: "json" }).$type<unknown[]>().notNull(),
  exercises: text({ mode: "json" }).$type<unknown[]>().notNull(),
  slot: text().notNull(),
  source_key: text(),
  created_at: text().notNull(),
  updated_at: text().notNull(),
});

/** One coach analysis per local week, written on its Monday (2026-10-06 design §3). Kept: it holds no conversation. */
export const insights = sqliteTable("insights", {
  week_start: text().primaryKey(),
  generated_at: text().notNull(),
  language: text().notNull(),
  model: text(),
  stats: text({ mode: "json" }).$type<unknown>().notNull(),
  report: text({ mode: "json" }).$type<unknown>().notNull(),
});

/**
 * Taps on the companion and opens of its bubble, counted per local day (2026-10-08 companions design §8), so the owner's
 * dashboard can tell whether people interact with it. Counts only: no time of day, nothing else about the person.
 */
export const companionInteractions = sqliteTable(
  "companion_interactions",
  {
    date: text().notNull(),
    kind: text().notNull(),
    count: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.date, t.kind] })],
);

/**
 * The companion's tips that have been shown (2026-10-23 pet tips design): each once, ever, with the local day and moment
 * it went into the chat and the day's numbers it was shown with.
 */
export const tipsSeen = sqliteTable("tips_seen", {
  id: text().primaryKey(),
  date: text().notNull(),
  seen_at: text().notNull(),
  vars: text({ mode: "json" }).$type<unknown>().notNull(),
});

/**
 * What the coach remembers about the person across days (2026-11-02 memories design): one short sentence each, saved
 * silently by the coach or added by hand in Settings, and listed there to edit or delete. A plan can end on a date.
 */
export const memories = sqliteTable("memories", {
  id: text().primaryKey(),
  kind: text().notNull(),
  text: text().notNull(),
  /** The last day it holds, for a plan or a trip; null for as long as it is true. */
  expires_on: text(),
  /** Who wrote it: the coach, from a message, or the person. */
  source: text().notNull(),
  message_id: text(),
  created_at: text().notNull(),
  updated_at: text().notNull(),
});

/**
 * Products looked up by barcode (2026-12-07 barcode design), kept so a second scan is instant and Open Food Facts is
 * asked once. `found` false remembers a miss for a day. `names` holds the name by language, translations included.
 */
export const products = sqliteTable("products", {
  barcode: text().primaryKey(),
  found: integer({ mode: "boolean" }).notNull(),
  names: text({ mode: "json" }).$type<Record<string, string>>().notNull(),
  brand: text().notNull(),
  unit: text().notNull(),
  serving_g: real(),
  pack_g: real(),
  beverage: integer({ mode: "boolean" }).notNull(),
  drink: text(),
  per_100: text({ mode: "json" }).$type<unknown>().notNull(),
  /** Food quality facts (2026-12-31); null on rows cached before then, which are looked up again. */
  quality: text({ mode: "json" }).$type<unknown>(),
  source: text().notNull(),
  fetched_at: text().notNull(),
});
