import type { z } from "zod";
import { ensureDay } from "../days/days.ts";
import type { Sql } from "../db/types.ts";
import { getEntry, insertEntry, itemsOf, mergeEntries, replaceEntryItems } from "../log/entries.ts";
import type { EntryBefore, ExerciseItemData, FoodItemData, NewEntry } from "../log/entries.ts";
import { MAX_BACKDATE_DAYS, READING_MAX_MMOL, READING_MIN_MMOL, TIME_HHMM, daysBetween, isIsoDate, toMmol } from "../shared.ts";
import type { EntrySource, GlucoseReading, Profile } from "../shared.ts";
import { exerciseKcal } from "../targets/targets.ts";
import { localDate, zonedTimeToInstant } from "../time.ts";
import { MEMORY_ID, deleteMemory, getMemory, newMemoryId, saveMemory } from "../memories/memories.ts";
import type { MemoryInput } from "../shared.ts";
import { ForgetInput, LogGlucoseInput, LogItemsInput, MergeEntriesInput, RememberInput, SaveProductInput, UpdateEntryInput, amountIssues } from "./tools.ts";
import { saveLabel } from "../products/products.ts";
import type { FoundProduct } from "../products/off.ts";
import type { Catalogue } from "../products/catalogue.ts";
import { labelFood } from "../products/label-match.ts";
import type { ExerciseToolItem, FoodToolItem } from "./tools.ts";

// Tool calls are validated and STAGED here; nothing touches the database until
// the whole coach loop succeeds and applyStaging() runs in the final transaction.

export interface Staging {
  creates: NewEntry[];
  updates: Map<string, { foods: FoodItemData[]; exercises: ExerciseItemData[] }>;
  /** Stored entries to combine into one card (2026-12-08), each list merged after the creates and updates. */
  merges: string[][];
  /** Memories to save, by id (2026-11-02 memories design), and the ids to forget. */
  remember: Map<string, MemoryInput>;
  forget: Set<string>;
  /** A product label read from a photo, to keep under its barcode (2026-12-08). */
  product: { barcode: string; product: FoundProduct } | null;
  /** Blood sugar readings (2026-12-24), written to health.db once the message's own transaction has committed. */
  readings: GlucoseReading[];
}

export function newStaging(): Staging {
  return { creates: [], updates: new Map(), merges: [], remember: new Map(), forget: new Set(), product: null, readings: [] };
}

export interface ToolContext {
  sql: Sql;
  profile: Profile;
  messageId: string;
  /** `photo` when the message had photos, otherwise `coach` (spec §5). */
  source: EntrySource;
  /** The day the message belongs to: the day open in the app. A chat filling in an earlier day changes that day only. */
  messageDate: string;
  sentAt: Date;
  today: string;
  /** The weight frozen in that day's snapshot, for exercise calories. */
  weightKg: (date: string) => number;
  staging: Staging;
  newId: () => string;
  /** The barcode whose label is in the message's photos, if the person came from the scanner. */
  barcode?: string | null;
  /** Italian products by name (2026-12-24): a branded item gets its label values from here. */
  catalogue?: Catalogue | null;
  /** Whether the person agreed to keep health records: readings are kept only then. */
  healthConsented?: boolean;
}

export interface ToolOutcome {
  content: string;
  isError: boolean;
}

const ok = (value: Record<string, unknown>): ToolOutcome => ({ content: JSON.stringify({ ok: true, ...value }), isError: false });
const fail = (message: string): ToolOutcome => ({ content: JSON.stringify({ ok: false, error: message }), isError: true });

function zodFailure(error: z.ZodError): ToolOutcome {
  return fail(error.issues.map((issue) => `${issue.path.map(String).join(".") || "input"}: ${issue.message}`).join("; "));
}

function foodFromTool(food: FoodToolItem, ctx: ToolContext): FoodItemData {
  const { product, ...item } = food;
  // Free sugars are part of the total: an estimate above it is held to it rather than sent back, which would cost a turn.
  const data = { ...item, added_sugars_g: Math.min(item.added_sugars_g, item.sugars_g), saved_food_id: null };
  return labelFood(data, product, ctx.catalogue, ctx.profile.language);
}

function exerciseFromTool(item: ExerciseToolItem, weightKg: number): ExerciseItemData {
  return { ...item, avg_hr: null, kcal: exerciseKcal(item.met, weightKg, item.duration_min), kcal_measured: false };
}

function summary(id: string, date: string, foods: FoodItemData[], exercises: ExerciseItemData[]) {
  return {
    entry_id: id,
    date,
    foods: foods.map((f) => ({ name: f.name, kcal: Math.round(f.kcal) })),
    exercises: exercises.map((x) => ({ name: x.name, kcal: Math.round(x.kcal) })),
  };
}

/**
 * Whether a message fills in an earlier day: sent on a later day than the one it belongs to, because that day was open
 * in the app (spec §6.6). A message typed at 23:55 that arrives after midnight is not: it was sent on its own day.
 */
export function fillsInPastDay(messageDate: string, sentAt: Date, timeZone: string): boolean {
  return localDate(sentAt, timeZone) > messageDate;
}

/** A chat on an earlier day fills in that day and nothing else. */
function backfilling(ctx: ToolContext): boolean {
  return fillsInPastDay(ctx.messageDate, ctx.sentAt, ctx.profile.timezone);
}

function backfillOnly(ctx: ToolContext): string {
  return `this chat is for ${ctx.messageDate}, so only that day can be logged or changed here`;
}

function logItems(raw: unknown, ctx: ToolContext): ToolOutcome {
  const parsed = LogItemsInput.safeParse(raw);
  if (!parsed.success) return zodFailure(parsed.error);
  const input = parsed.data;
  const date = input.date ?? ctx.messageDate;
  if (!isIsoDate(date)) return fail(`date must be YYYY-MM-DD, got "${date}"`);
  if (date > ctx.today) return fail("date is in the future");
  if (daysBetween(date, ctx.today) > MAX_BACKDATE_DAYS) return fail(`date is more than ${MAX_BACKDATE_DAYS} days ago`);
  if (backfilling(ctx) && date !== ctx.messageDate) return fail(backfillOnly(ctx));
  if (input.time !== null && !TIME_HHMM.test(input.time)) return fail(`time must be HH:MM, got "${input.time}"`);
  const issues = amountIssues(input);
  if (issues.length > 0) return fail(issues.join("; "));

  const timeZone = ctx.profile.timezone;
  const loggedAt =
    input.time !== null ? zonedTimeToInstant(date, input.time, timeZone)
    // A day being filled in was not sent on, so its untimed items go to midday like any other day's.
    : date === ctx.messageDate && !backfilling(ctx) ? ctx.sentAt
    : zonedTimeToInstant(date, "12:00", timeZone);
  const weight = ctx.weightKg(date);
  const entry: NewEntry = {
    id: ctx.newId(),
    date,
    logged_at: loggedAt.toISOString(),
    source: ctx.source,
    message_id: ctx.messageId,
    foods: input.foods.map((food) => foodFromTool(food, ctx)),
    exercises: input.exercises.map((item) => exerciseFromTool(item, weight)),
  };
  ctx.staging.creates.push(entry);
  return ok(summary(entry.id, date, entry.foods, entry.exercises));
}

function updateEntry(raw: unknown, ctx: ToolContext): ToolOutcome {
  const parsed = UpdateEntryInput.safeParse(raw);
  if (!parsed.success) return zodFailure(parsed.error);
  const input = parsed.data;
  const issues = amountIssues(input);
  if (issues.length > 0) return fail(issues.join("; "));

  const staged = ctx.staging.creates.find((e) => e.id === input.entry_id);
  if (staged) {
    const weight = ctx.weightKg(staged.date);
    staged.foods = input.foods.map((food) => foodFromTool(food, ctx));
    staged.exercises = input.exercises.map((item) => exerciseFromTool(item, weight));
    return ok(summary(staged.id, staged.date, staged.foods, staged.exercises));
  }

  if (ctx.staging.merges.some((ids) => ids.includes(input.entry_id))) return fail("this entry is being merged in this reply; correct it in a later message");
  const existing = getEntry(ctx.sql, input.entry_id);
  if (!existing) return fail(`there is no entry with id ${input.entry_id}`);
  if (backfilling(ctx) && existing.date !== ctx.messageDate) return fail(backfillOnly(ctx));
  if (daysBetween(existing.date, ctx.today) > MAX_BACKDATE_DAYS) {
    return fail(`entries older than ${MAX_BACKDATE_DAYS} days can't be changed here`);
  }
  const weight = ctx.weightKg(existing.date);
  const foods = input.foods.map((food) => foodFromTool(food, ctx));
  const exercises = input.exercises.map((item) => exerciseFromTool(item, weight));
  ctx.staging.updates.set(existing.id, { foods, exercises });
  return ok(summary(existing.id, existing.date, foods, exercises));
}

function mergeItems(raw: unknown, ctx: ToolContext): ToolOutcome {
  const parsed = MergeEntriesInput.safeParse(raw);
  if (!parsed.success) return zodFailure(parsed.error);
  const ids = [...new Set(parsed.data.entry_ids)];
  if (ids.length < 2) return fail("name at least two different entries to merge");
  const found: { id: string; date: string; logged_at: string; staged: boolean }[] = [];
  for (const id of ids) {
    if (ctx.staging.updates.has(id)) return fail(`entry ${id} was corrected in this reply; merge it in a later message`);
    if (ctx.staging.merges.some((list) => list.includes(id))) return fail(`entry ${id} is already being merged`);
    const staged = ctx.staging.creates.find((e) => e.id === id);
    const entry = staged ?? getEntry(ctx.sql, id);
    if (!entry) return fail(`there is no entry with id ${id}`);
    found.push({ id, date: entry.date, logged_at: entry.logged_at, staged: Boolean(staged) });
  }
  const date = found[0].date;
  if (found.some((e) => e.date !== date)) return fail("only entries on the same day can be merged");
  if (backfilling(ctx) && date !== ctx.messageDate) return fail(backfillOnly(ctx));
  if (daysBetween(date, ctx.today) > MAX_BACKDATE_DAYS) return fail(`entries older than ${MAX_BACKDATE_DAYS} days can't be changed here`);
  const ordered = [...found].sort((a, b) => a.logged_at.localeCompare(b.logged_at));
  if (ordered.every((e) => e.staged)) {
    // All logged in this same reply: combine them before anything is written.
    const [first, ...rest] = ordered.map((e) => ctx.staging.creates.find((c) => c.id === e.id) as NewEntry);
    for (const entry of rest) {
      first.foods.push(...entry.foods);
      first.exercises.push(...entry.exercises);
    }
    ctx.staging.creates = ctx.staging.creates.filter((c) => !rest.includes(c));
    return ok(summary(first.id, first.date, first.foods, first.exercises));
  }
  ctx.staging.merges.push(ordered.map((e) => e.id));
  return ok({ entry_id: ordered[0].id, date, merged: ordered.length });
}

function remember(raw: unknown, ctx: ToolContext): ToolOutcome {
  if (ctx.profile.memories !== "on") return fail("memories are switched off in Settings");
  const parsed = RememberInput.safeParse(raw);
  if (!parsed.success) return zodFailure(parsed.error);
  const { kind, text, until, replaces } = parsed.data;
  if (!text.trim()) return fail("text must not be empty");
  if (until !== null && !isIsoDate(until)) return fail(`until must be YYYY-MM-DD, got "${until}"`);
  if (replaces !== null && !ctx.staging.remember.has(replaces) && !(MEMORY_ID.test(replaces) && getMemory(ctx.sql, replaces))) {
    return fail(`there is no memory with id ${replaces}`);
  }
  const id = replaces ?? newMemoryId();
  ctx.staging.forget.delete(id);
  ctx.staging.remember.set(id, { kind, text: text.trim(), expires_on: until });
  return ok({ id });
}

function forget(raw: unknown, ctx: ToolContext): ToolOutcome {
  const parsed = ForgetInput.safeParse(raw);
  if (!parsed.success) return zodFailure(parsed.error);
  const { id } = parsed.data;
  if (ctx.staging.remember.delete(id)) {
    // Saved earlier in this same reply: dropping it is enough, unless it updated a stored one.
    if (!getMemory(ctx.sql, id)) return ok({ id });
  } else if (!MEMORY_ID.test(id) || !getMemory(ctx.sql, id)) {
    return fail(`there is no memory with id ${id}`);
  }
  ctx.staging.forget.add(id);
  return ok({ id });
}

function saveProduct(raw: unknown, ctx: ToolContext): ToolOutcome {
  if (!ctx.barcode) return fail("there is no scanned barcode to save a label under");
  const parsed = SaveProductInput.safeParse(raw);
  if (!parsed.success) return zodFailure(parsed.error);
  const p = parsed.data;
  if (p.barcode !== ctx.barcode) return fail(`barcode must be ${ctx.barcode}, the one the person scanned`);
  if (!p.name.trim()) return fail("name must not be empty");
  const n = p.per_100;
  const grams = [n.protein_g, n.carbs_g, n.fat_g, n.fibre_g, n.saturated_fat_g, n.sugars_g, n.salt_g];
  if (n.kcal < 0 || n.kcal > 950) return fail("per_100.kcal must be between 0 and 950");
  if (grams.some((g) => g < 0 || g > 100)) return fail("per_100 amounts must be between 0 and 100 g");
  if (n.added_sugars_g !== null && (n.added_sugars_g < 0 || n.added_sugars_g > n.sugars_g)) return fail("per_100.added_sugars_g must be between 0 and sugars_g");
  if (n.alcohol_pct < 0 || n.alcohol_pct > 80) return fail("per_100.alcohol_pct must be between 0 and 80");
  if (n.micros.some((m) => m.amount < 0)) return fail("per_100.micros amounts must not be negative");
  const size = (v: number | null) => (v !== null && v > 0 && v <= 5000 ? v : null);
  const name = p.name.trim().slice(0, 150);
  ctx.staging.product = {
    barcode: p.barcode,
    product: {
      names: { [ctx.profile.language]: name, _: name },
      brand: p.brand.trim().slice(0, 100),
      unit: p.unit,
      serving_g: size(p.serving_g),
      pack_g: size(p.pack_g),
      beverage: p.unit === "ml",
      drink: n.alcohol_pct > 0.5 ? "cocktail" : null,
      per_100: { ...n, alcohol_pct: n.alcohol_pct > 0.5 ? n.alcohol_pct : 0 },
    },
  };
  return ok({ barcode: p.barcode, saved: true });
}

function logGlucose(raw: unknown, ctx: ToolContext): ToolOutcome {
  if (!ctx.healthConsented) return fail("health records are off, so readings can't be kept: say they can turn them on in the Health tab");
  const parsed = LogGlucoseInput.safeParse(raw);
  if (!parsed.success) return zodFailure(parsed.error);
  const input = parsed.data;
  const date = input.date ?? ctx.messageDate;
  if (!isIsoDate(date)) return fail(`date must be YYYY-MM-DD, got "${date}"`);
  if (date > ctx.today) return fail("date is in the future");
  if (daysBetween(date, ctx.today) > MAX_BACKDATE_DAYS) return fail(`date is more than ${MAX_BACKDATE_DAYS} days ago`);
  if (input.time !== null && !TIME_HHMM.test(input.time)) return fail(`time must be HH:MM, got "${input.time}"`);
  const mmol = toMmol(input.value, input.unit === "mg/dL" ? "mgdl" : "mmol");
  if (!(mmol >= READING_MIN_MMOL && mmol <= READING_MAX_MMOL)) return fail(`${input.value} ${input.unit} is not a blood sugar reading; check the number or the unit with them`);
  const timeZone = ctx.profile.timezone;
  const takenAt =
    input.time !== null ? zonedTimeToInstant(date, input.time, timeZone)
    : date === ctx.messageDate && !backfilling(ctx) ? ctx.sentAt
    : zonedTimeToInstant(date, "12:00", timeZone);
  const id = ctx.newId();
  ctx.staging.readings.push({ id, date, taken_at: takenAt.toISOString(), mmol: Math.round(mmol * 100) / 100, context: input.context, message_id: ctx.messageId });
  return ok({ reading_id: id, date, mmol: Math.round(mmol * 10) / 10 });
}

export function executeTool(name: string, input: unknown, ctx: ToolContext): ToolOutcome {
  if (name === "log_glucose") return logGlucose(input, ctx);
  if (name === "save_product") return saveProduct(input, ctx);
  if (name === "log_items") return logItems(input, ctx);
  if (name === "update_entry") return updateEntry(input, ctx);
  if (name === "merge_entries") return mergeItems(input, ctx);
  if (name === "remember") return remember(input, ctx);
  if (name === "forget") return forget(input, ctx);
  return fail(`unknown tool ${name}`);
}

/**
 * Writes everything staged. Run inside the message's final transaction. Each stored entry it changes is added to
 * `befores` as it was, so the reply's Undo can put it back.
 */
export function applyStaging(
  sql: Sql,
  staging: Staging,
  profile: Profile,
  nowIso: string,
  befores: EntryBefore[] = [],
  messageId: string | null = null,
): string[] {
  const changed: string[] = [];
  for (const entry of staging.creates) {
    ensureDay(sql, profile, entry.date, nowIso);
    insertEntry(sql, entry, nowIso);
    changed.push(entry.id);
  }
  // An entry deleted while the coach was thinking stays deleted, and gets no card.
  for (const [id, items] of staging.updates) {
    const before = getEntry(sql, id);
    if (!before || !replaceEntryItems(sql, id, items.foods, items.exercises, nowIso)) continue;
    changed.push(id);
    befores.push({ entry_id: id, ...itemsOf(before), edited: before.edited, changed_at: nowIso });
  }
  // Merges come last, so an entry logged in this reply can be folded into an older one. Its card goes with it.
  for (const ids of staging.merges) {
    const before = mergeEntries(sql, ids, nowIso);
    if (!before) continue;
    for (const gone of before.merged ?? []) {
      const at = changed.indexOf(gone.entry_id);
      if (at >= 0) changed.splice(at, 1);
    }
    if (!changed.includes(before.entry_id)) changed.push(before.entry_id);
    befores.push(before);
  }
  for (const [id, memory] of staging.remember) saveMemory(sql, id, memory, "coach", nowIso, messageId);
  for (const id of staging.forget) deleteMemory(sql, id);
  if (staging.product) saveLabel(sql, staging.product.barcode, staging.product.product, nowIso);
  return changed;
}
