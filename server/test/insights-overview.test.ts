import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { insightsOverview } from "../src/insights/overview.ts";
import { insertEntry } from "../src/log/entries.ts";
import type { ExerciseItemData, FoodItemData } from "../src/log/entries.ts";
import { getProfile, saveProfile } from "../src/profile/profile.ts";
import { addDays } from "../src/shared.ts";
import type { Profile } from "../src/shared.ts";
import { makeProfile, openTestDb, sampleEntry, sampleExercise, sampleFood, testApp } from "./helpers.ts";
import type { TestApp } from "./helpers.ts";

// 2026-10-07 is a Wednesday; 08:00 in London.
const NOW = new Date("2026-10-07T07:00:00.000Z");
const TODAY = "2026-10-07";

type Db = ReturnType<typeof openTestDb>["db"];

function log(db: Db, date: string, items: { foods?: FoodItemData[]; exercises?: ExerciseItemData[] }) {
  db.transaction((tx) =>
    insertEntry(tx, sampleEntry({ id: randomUUID(), date, logged_at: `${date}T12:00:00.000Z`, foods: items.foods ?? [], exercises: items.exercises ?? [] }), NOW.toISOString()),
  );
}

let test: ReturnType<typeof openTestDb>;
let db: Db;
let profile: Profile;
beforeEach(() => {
  test = openTestDb();
  db = test.db;
  saveProfile(db, makeProfile(), NOW.toISOString());
  profile = getProfile(db) as Profile;
});
afterEach(() => test.close());

describe("insightsOverview", () => {
  it("lays out 26 Monday-to-Sunday weeks up to today, with a score for each logged day", () => {
    log(db, "2026-10-05", {
      foods: [sampleFood({ name: "Lentil soup", kcal: 2350, protein_g: 200, fibre_g: 40, sugars_g: 20, saturated_fat_g: 10, groups: [{ group: "legumes", portions: 1 }] })],
      exercises: [sampleExercise({ duration_min: 45 })],
    });
    const overview = insightsOverview(db, profile, NOW);
    expect(overview.days).toHaveLength(25 * 7 + 3); // Monday to Wednesday of this week
    expect(overview.days[0].date).toBe(addDays("2026-10-05", -25 * 7));
    expect(overview.days.at(-1)?.date).toBe(TODAY);
    const monday = overview.days.find((d) => d.date === "2026-10-05");
    expect(monday).toMatchObject({ logged: true, plants: 1, training_min: 45, alcohol_units: 0 });
    expect(monday?.score).toBeGreaterThanOrEqual(4); // protein, fibre, limits and training at least
    expect(overview.days.find((d) => d.date === "2026-10-04")).toMatchObject({ logged: false, score: null });
    expect(overview).toMatchObject({ logged_days: 1, streak: 0 }); // Tuesday was empty
  });

  it("counts the streak back from yesterday when today is still empty", () => {
    for (let d = 1; d <= 4; d++) log(db, addDays(TODAY, -d), { foods: [sampleFood()] });
    log(db, addDays(TODAY, -6), { foods: [sampleFood()] });
    expect(insightsOverview(db, profile, NOW).streak).toBe(4);
  });

  it("draws the last 7 finished days against the weeks before them", () => {
    for (let d = 1; d <= 35; d++) {
      const recent = d <= 7;
      log(db, addDays(TODAY, -d), {
        foods: [sampleFood({ name: recent ? `Veg ${d}` : "Rice", kcal: 2000, protein_g: recent ? 150 : 100, fibre_g: 20, alcohol_units: recent ? 0 : 2, groups: [{ group: "vegetables", portions: 1 }] })],
        exercises: recent ? [sampleExercise({ duration_min: 30 })] : [],
      });
    }
    const shape = insightsOverview(db, profile, NOW).shape;
    expect(shape).toMatchObject({ period_start: "2026-09-30", period_end: "2026-10-06" });
    expect(shape?.week.plants).toBeCloseTo(7 / 30, 2);
    expect(shape?.week.training).toBeCloseTo(210 / 150, 2);
    expect(shape?.week.dry).toBe(1);
    expect(shape?.average?.dry).toBe(0);
    expect(shape?.week.protein).toBeGreaterThan(shape?.average?.protein ?? 9);
    expect(shape?.best_start).not.toBeNull();
  });

  it("compares the days after drinking with the rest, once there are three of them", () => {
    for (let d = 1; d <= 20; d++) {
      const drinks = d % 4 === 0;
      log(db, addDays(TODAY, -d), { foods: [sampleFood({ kcal: 2000, sugars_g: 40, alcohol_units: drinks ? 3 : 0 })] });
    }
    // The day after each drinking day had more sugar.
    for (const d of [3, 7, 11, 15, 19]) log(db, addDays(TODAY, -d), { foods: [sampleFood({ kcal: 400, sugars_g: 30 })] });
    const drinks = insightsOverview(db, profile, NOW).drinks;
    expect(drinks?.day_afters).toBe(5);
    expect(drinks?.after.sugars_g).toBe(70);
    expect(drinks?.usual.sugars_g).toBe(40);
    expect(drinks?.after.kcal).toBe(2400);
  });

  it("leaves the shape and drinks out with nothing to compare", () => {
    const overview = insightsOverview(db, profile, NOW);
    expect(overview.shape).toBeNull();
    expect(overview.drinks).toBeNull();
    expect(overview.gains).toEqual([]);
  });
});

describe("GET /api/insights/overview", () => {
  let ctx: TestApp | undefined;
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
  });

  it("serves the overview, and asks for a profile first", async () => {
    ctx = await testApp({ now: NOW, ai: null });
    expect((await ctx.app.inject({ method: "GET", url: "/api/insights/overview", headers: ctx.headers })).statusCode).toBe(409);
    saveProfile(ctx.db, makeProfile(), NOW.toISOString());
    const res = await ctx.app.inject({ method: "GET", url: "/api/insights/overview", headers: ctx.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().days).toHaveLength(178);
  });
});
