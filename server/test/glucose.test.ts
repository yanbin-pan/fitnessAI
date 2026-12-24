import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyStaging, executeTool, newStaging } from "../src/coach/staging.ts";
import type { ToolContext } from "../src/coach/staging.ts";
import { buildDayView } from "../src/days/days.ts";
import { addReading, dayGlucose, deleteReading, glucoseContext, glucoseFocus, glucoseInsights, listReadings } from "../src/glucose/glucose.ts";
import { addDocument, addFact, deleteHealthData, grantConsent } from "../src/health/records.ts";
import type { Document } from "../src/health/records.ts";
import { insertEntry } from "../src/log/entries.ts";
import type { ExerciseItemData, FoodItemData } from "../src/log/entries.ts";
import { getProfile, saveProfile } from "../src/profile/profile.ts";
import { addDays, fromMmol, mealGlucose, toMmol, walkTipMeal } from "../src/shared.ts";
import type { Entry, LabMarker, Profile, ProfileInput } from "../src/shared.ts";
import { markTipSeen, seenTips } from "../src/tips/tips.ts";
import { makeProfile, openTestDb, openTestHealthDb, sampleExercise, sampleFood } from "./helpers.ts";

// Blood sugar (2026-12-24 blood glucose ideas): carb partners, walks after meals, readings typed in the chat.

const NOW = new Date("2026-10-07T18:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const TODAY = "2026-10-07";

const PASTA = sampleFood({ name: "Pasta al pomodoro", kcal: 520, protein_g: 14, carbs_g: 90, fibre_g: 4, groups: [] });
const SALAD = sampleFood({ name: "Side salad", kcal: 60, protein_g: 2, carbs_g: 5, fibre_g: 3, groups: [{ group: "vegetables", portions: 1 }] });
const WALK = sampleExercise({ name: "Walk", activity: "walking" as ExerciseItemData["activity"], duration_min: 15, met: 3.5 });

function entry(at: string, foods: FoodItemData[], exercises: ExerciseItemData[] = []): Entry {
  return {
    id: randomUUID(), date: at.slice(0, 10), logged_at: at, source: "coach", message_id: null, edited: false,
    foods: foods.map((f, i) => ({ ...f, id: `f${i}`, position: i })),
    exercises: exercises.map((x, i) => ({ ...x, id: `x${i}`, position: i })),
  } as Entry;
}

describe("carb partners and walks", () => {
  it("marks a carb-heavy meal alone, with a partner, and walked after", () => {
    const lunch = entry("2026-10-07T12:00:00.000Z", [PASTA]);
    expect(mealGlucose(lunch, [lunch])).toEqual({ carbs_g: 90, partner: "alone", walked: false });
    const withSalad = entry("2026-10-07T12:00:00.000Z", [PASTA, SALAD]);
    const walk = entry("2026-10-07T13:00:00.000Z", [], [WALK]);
    expect(mealGlucose(withSalad, [withSalad, walk])).toEqual({ carbs_g: 95, partner: "partner", walked: true });
    // A walk more than 90 minutes later, or before the meal, isn't one after it.
    const late = entry("2026-10-07T14:00:00.000Z", [], [WALK]);
    expect(mealGlucose(lunch, [lunch, late])?.walked).toBe(false);
  });

  it("counts cards logged close together as one meal, chipped once on its main card", () => {
    const pasta = entry("2026-10-07T12:30:00.000Z", [PASTA]);
    const steak = entry("2026-10-07T12:40:00.000Z", [sampleFood({ name: "Steak", carbs_g: 0, protein_g: 40 })]);
    const salad = entry("2026-10-07T13:20:00.000Z", [SALAD]);
    const day = [pasta, steak, salad];
    expect(mealGlucose(pasta, day)).toEqual({ carbs_g: 95, partner: "partner", walked: false });
    expect(mealGlucose(steak, day)).toBeNull();
    expect(mealGlucose(salad, day)).toBeNull();
    // A salad two hours later is another sitting: the pasta went alone.
    const late = entry("2026-10-07T14:30:00.000Z", [SALAD]);
    expect(mealGlucose(pasta, [pasta, late])?.partner).toBe("alone");
    // The walk tip times from the sitting's last card, and names the main one.
    expect(walkTipMeal(day, new Date("2026-10-07T13:30:00.000Z"))).toBeNull();
    expect(walkTipMeal([pasta, late], new Date("2026-10-07T13:00:00.000Z"))?.id).toBe(pasta.id);
  });

  it("leaves small meals and drinks-only entries alone", () => {
    expect(mealGlucose(entry("2026-10-07T08:00:00.000Z", [sampleFood({ carbs_g: 20 })]), [])).toBeNull();
    expect(mealGlucose(entry("2026-10-07T08:00:00.000Z", [], [WALK]), [])).toBeNull();
  });

  it("offers the walk tip 15 to 60 minutes after a big or lone carb meal, unless something active came after", () => {
    const lunch = entry("2026-10-07T12:00:00.000Z", [PASTA]);
    expect(walkTipMeal([lunch], new Date("2026-10-07T12:10:00.000Z"))).toBeNull();
    expect(walkTipMeal([lunch], new Date("2026-10-07T12:20:00.000Z"))?.id).toBe(lunch.id);
    expect(walkTipMeal([lunch], new Date("2026-10-07T13:05:00.000Z"))).toBeNull();
    const walk = entry("2026-10-07T12:15:00.000Z", [], [WALK]);
    expect(walkTipMeal([lunch, walk], new Date("2026-10-07T12:30:00.000Z"))).toBeNull();
    // A partnered meal under 60 g of carbs needs no walk tip.
    const modest = entry("2026-10-07T12:00:00.000Z", [sampleFood({ carbs_g: 45, protein_g: 30 })]);
    expect(walkTipMeal([modest], new Date("2026-10-07T12:30:00.000Z"))).toBeNull();
  });

  it("converts between mmol/L and mg/dL", () => {
    expect(fromMmol(toMmol(142, "mgdl"), "mmol")).toBe(7.9);
    expect(fromMmol(7.9, "mgdl")).toBe(142);
  });
});

describe("blood sugar in the app", () => {
  let fit: ReturnType<typeof openTestDb>;
  let health: ReturnType<typeof openTestHealthDb>;
  let profile: Profile;
  const save = (overrides: Partial<ProfileInput> = {}) => {
    saveProfile(fit.db, makeProfile(overrides), NOW_ISO);
    profile = getProfile(fit.db) as Profile;
  };
  beforeEach(() => {
    fit = openTestDb();
    health = openTestHealthDb();
    save();
  });
  afterEach(() => {
    fit.close();
    health.close();
  });

  const log = (at: string, foods: FoodItemData[], exercises: ExerciseItemData[] = []) =>
    fit.db.transaction((tx) =>
      insertEntry(tx, { id: randomUUID(), date: at.slice(0, 10), logged_at: at, source: "coach", message_id: null, foods, exercises }, NOW_ISO),
    );
  const reading = (date: string, mmol: number, context: "fasting" | "after_meal" = "after_meal") =>
    addReading(health.db, { id: randomUUID(), date, taken_at: `${date}T13:30:00.000Z`, mmol, context, message_id: "m1" }, NOW_ISO);

  it("is off until health records are on and something points to blood sugar", () => {
    expect(glucoseFocus(health.db, profile)).toBe(false);
    grantConsent(health.db, NOW_ISO);
    expect(glucoseFocus(health.db, profile)).toBe(false);
    addFact(health.db, { kind: "condition", code: "prediabetes", label: "Prediabetes", detail: "", level: null, started_on: null, ended_on: null, status: "active", shared: true }, NOW_ISO);
    expect(glucoseFocus(health.db, profile)).toBe(true);
    save({ about: { glucose: "off" } });
    expect(glucoseFocus(health.db, profile)).toBe(false);
  });

  it("turns on with an HbA1c above its range, a reading, or by hand", () => {
    grantConsent(health.db, NOW_ISO);
    const hba1c: Document["observations"][number] = {
      code: "hba1c" as LabMarker, name: "HbA1c", printed_name: "", value: 44, text_value: "", unit: "mmol/mol", ref_low: null, ref_high: 42,
    };
    addDocument(health.db, { kind: "lab", taken_on: "2026-09-01", title: "", source: "", language: "", summary: "", observations: [hba1c], facts: [], suggestions: [], message_id: null }, NOW_ISO);
    expect(glucoseFocus(health.db, profile)).toBe(true);
    deleteHealthData(health.db);
    grantConsent(health.db, NOW_ISO);
    reading(TODAY, 7.8);
    expect(glucoseFocus(health.db, profile)).toBe(true);
    deleteHealthData(health.db);
    save({ about: { glucose: "on" } });
    expect(glucoseFocus(health.db, profile)).toBe(true);
  });

  it("puts the day's readings and the focus on the day's view", () => {
    grantConsent(health.db, NOW_ISO);
    reading(TODAY, 7.8);
    reading(addDays(TODAY, -1), 5.6, "fasting");
    const view = buildDayView(fit.db, profile, TODAY, TODAY, NOW_ISO, [], health.db);
    expect(view.glucose).toMatchObject({ focus: true, unit: "mmol", readings: [{ mmol: 7.8, context: "after_meal" }] });
    expect(buildDayView(fit.db, profile, TODAY, TODAY, NOW_ISO, []).glucose).toBeUndefined();
    save({ language: "it" });
    expect(dayGlucose(health.db, profile, TODAY)?.unit).toBe("mgdl");
  });

  it("counts the week's carb-heavy meals, their partners and walks, and names the food that most often goes alone", () => {
    save({ about: { glucose: "on" } });
    for (const d of [0, 1, 2, 3]) log(`${addDays(TODAY, -d)}T12:00:00.000Z`, [PASTA]);
    log(`${addDays(TODAY, -4)}T12:00:00.000Z`, [PASTA, SALAD]);
    log(`${addDays(TODAY, -4)}T13:00:00.000Z`, [], [WALK]);
    log(`${addDays(TODAY, -10)}T12:00:00.000Z`, [PASTA, SALAD]);
    const g = glucoseInsights(fit.db, health.db, profile, NOW);
    expect(g.focus).toBe(true);
    expect(g.period_start).toBe(addDays(TODAY, -6));
    expect(g.meals).toHaveLength(5);
    expect(g.meals.filter((m) => m.partner === "partner")).toHaveLength(1);
    expect(g.meals.filter((m) => m.walked)).toHaveLength(1);
    expect(g.alone_most).toEqual({ name: "Pasta al pomodoro", times: 4, of: 5 });
    expect(g.walks).toHaveLength(7);
    expect(g.walks.find((w) => w.date === addDays(TODAY, -4))).toEqual({ date: addDays(TODAY, -4), meals: 1, walked: 1 });
    expect(g.previous).toEqual({ meals: 1, partnered: 1, walked: 0 });
    expect(g.marker).toBeNull();
  });

  it("gives the coach the readings in the person's unit and their own range, only while the features are on", () => {
    const stamp = (iso: string) => iso.slice(0, 16).replace("T", " ");
    expect(glucoseContext(fit.db, health.db, profile, NOW, stamp)).toBeNull();
    grantConsent(health.db, NOW_ISO);
    reading(TODAY, 7.8);
    save({ about: { glucose_unit: "mgdl", glucose_low: 3.9, glucose_high: 10 } });
    const context = glucoseContext(fit.db, health.db, profile, NOW, stamp);
    expect(context).toMatchObject({ unit: "mg/dL", target_range: "70-180, set by the person", readings_14d: [{ value: 141, context: "after_meal" }] });
  });

  it("keeps a reading the coach logs once health records are on, in mmol/L", () => {
    let n = 0;
    const ctx = (consented: boolean): ToolContext => ({
      sql: fit.db, profile, messageId: "msg-1", source: "coach", messageDate: TODAY, sentAt: new Date("2026-10-07T13:30:00.000Z"),
      today: TODAY, weightKg: () => 80, staging: newStaging(), newId: () => `r-${++n}`, healthConsented: consented,
    });
    const input = { value: 142, unit: "mg/dL", context: "after_meal", date: null, time: null };
    expect(executeTool("log_glucose", input, ctx(false)).isError).toBe(true);
    const on = ctx(true);
    const outcome = executeTool("log_glucose", input, on);
    expect(outcome.isError).toBe(false);
    expect(on.staging.readings).toEqual([{ id: "r-1", date: TODAY, taken_at: "2026-10-07T13:30:00.000Z", mmol: 7.88, context: "after_meal", message_id: "msg-1" }]);
    expect(executeTool("log_glucose", { ...input, value: 1420 }, on).isError).toBe(true);
    // Readings never touch fitness.db: applying the staging changes no entry.
    expect(applyStaging(fit.db, on.staging, profile, NOW_ISO)).toEqual([]);
  });

  it("lists, deletes and wipes readings with the rest of the health data", () => {
    grantConsent(health.db, NOW_ISO);
    reading(TODAY, 7.8);
    const [kept] = listReadings(health.db, TODAY, TODAY);
    expect(deleteReading(health.db, kept.id)).toBe(true);
    expect(deleteReading(health.db, kept.id)).toBe(false);
    reading(TODAY, 6.1);
    deleteHealthData(health.db);
    expect(listReadings(health.db, TODAY, TODAY)).toEqual([]);
  });
});

describe("the walk tip", () => {
  let fit: ReturnType<typeof openTestDb>;
  beforeEach(() => {
    fit = openTestDb();
  });
  afterEach(() => fit.close());

  it("can come again on another day, once a day, within the daily limit", () => {
    expect(markTipSeen(fit.db, { id: "walk-after-meal", vars: { meal: "Pasta" } }, "2026-10-06", NOW_ISO, 2)).toBe(true);
    expect(markTipSeen(fit.db, { id: "walk-after-meal", vars: { meal: "Pasta" } }, "2026-10-06", NOW_ISO, 2)).toBe(true);
    expect(markTipSeen(fit.db, { id: "walk-after-meal", vars: { meal: "Rice" } }, TODAY, NOW_ISO, 2)).toBe(true);
    expect(seenTips(fit.db).map((tip) => [tip.id, tip.date, tip.vars.meal])).toEqual([
      ["walk-after-meal", "2026-10-06", "Pasta"],
      ["walk-after-meal", TODAY, "Rice"],
    ]);
    expect(markTipSeen(fit.db, { id: "close-day", vars: {} }, TODAY, NOW_ISO, 2)).toBe(true);
    expect(markTipSeen(fit.db, { id: "menu-photo", vars: {} }, TODAY, NOW_ISO, 2)).toBe(false);
  });
});
