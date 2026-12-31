import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AiError } from "../src/ai/client.ts";
import { insights } from "../src/db/schema.ts";
import { callsOn, recordRun } from "../src/coach/usage.ts";
import { ensureWeeklyInsight, insightsHistory, latestInsight, weekStartOf } from "../src/insights/insights.ts";
import { INSIGHTS_INSTRUCTIONS, InsightReportSchema, insightsInstructions, reportJsonSchema } from "../src/insights/report.ts";
import { computeStats, loggedDays, weeklySeries } from "../src/insights/stats.ts";
import { runInsights } from "../src/jobs.ts";
import { insertEntry } from "../src/log/entries.ts";
import type { ExerciseItemData, FoodItemData } from "../src/log/entries.ts";
import { getProfile, saveProfile } from "../src/profile/profile.ts";
import { addDays } from "../src/shared.ts";
import type { InsightReport, Profile } from "../src/shared.ts";
import { fakeAi, jsonReply, stopWith } from "./fake-ai.ts";
import { makeProfile, openTestDb, sampleEntry, sampleExercise, sampleFood, testApp } from "./helpers.ts";
import type { TestApp } from "./helpers.ts";

// 2026-10-05 is a Monday; 08:00 in London.
const MONDAY = new Date("2026-10-05T07:00:00.000Z");
const TODAY = "2026-10-05";

const REPORT: InsightReport = {
  headline: "Steady weeks: protein is on target, fibre is short.",
  goals: [
    { kind: "build_muscle", title: "Build muscle", status: "good", detail: "Protein at 1.8 g per kg on 3 strength days.", helped: ["Eggs"], next: ["Add a leg day"] },
  ],
  nutrition: {
    summary: "You eat close to your calories.",
    findings: [
      { title: "Fibre is low", detail: "18 g a day against 30 g.", severity: "act", foods: ["Oats", "Lentils", "Pears"] },
      { title: "Protein on target", detail: "1.8 g per kg.", severity: "good", foods: [] },
    ],
  },
  training: { summary: "Three sessions a week.", findings: [{ title: "Legs missing", detail: "No leg sets.", severity: "watch", foods: [] }] },
  recovery: { status: "balanced", detail: "Load is steady at 1.0." },
  focus: ["Add a pear to lunch."],
  quality_tip: "Swap one biscuit snack for a pear and a few almonds.",
};

type Db = ReturnType<typeof openTestDb>["db"];

function log(db: Db, date: string, items: { foods?: FoodItemData[]; exercises?: ExerciseItemData[] }) {
  db.transaction((tx) =>
    insertEntry(tx, sampleEntry({ id: randomUUID(), date, logged_at: `${date}T12:00:00.000Z`, foods: items.foods ?? [], exercises: items.exercises ?? [] }), MONDAY.toISOString()),
  );
}

/** Something logged on each of the `count` days before today. */
function days(db: Db, count: number) {
  for (let d = 1; d <= count; d++) log(db, addDays(TODAY, -d), { foods: [sampleFood({ kcal: 2000, protein_g: 140, fibre_g: 18 })] });
}

let test: ReturnType<typeof openTestDb>;
let db: Db;
let profile: Profile;
beforeEach(() => {
  test = openTestDb();
  db = test.db;
  saveProfile(db, makeProfile(), MONDAY.toISOString());
  profile = getProfile(db) as Profile;
});
afterEach(() => test.close());

describe("weekStartOf", () => {
  it("finds the Monday of a date's week", () => {
    expect(weekStartOf("2026-10-05")).toBe("2026-10-05");
    expect(weekStartOf("2026-10-03")).toBe("2026-09-28"); // a Saturday
    expect(weekStartOf("2026-10-11")).toBe("2026-10-05"); // a Sunday
  });
});

describe("computeStats", () => {
  it("averages nutrition over the days with food, against each day's targets and the upper limits", () => {
    log(db, "2026-10-01", { foods: [sampleFood({ kcal: 1800, protein_g: 120, fibre_g: 20, salt_g: 5, alcohol_units: 2, groups: [{ group: "vegetables", portions: 3 }] })] });
    log(db, "2026-10-02", { foods: [sampleFood({ kcal: 2200, protein_g: 160, fibre_g: 30, salt_g: 7, alcohol_units: 0, groups: [{ group: "vegetables", portions: 1 }] })] });
    const stats = computeStats(db, profile, "2026-10-04", MONDAY.toISOString());
    expect(stats).toMatchObject({ period_start: "2026-09-28", period_end: "2026-10-04", days_logged: 2, food_days: 2, protein_g_per_kg: 1.8 });
    expect(stats.nutrients.kcal.average).toBe(2000);
    expect(stats.nutrients.kcal.target).toBeCloseTo(2345.8, 1); // the profile's daily target (no exercise those days)
    expect(stats.nutrients.salt_g).toEqual({ average: 6, target: 6 });
    expect(stats.nutrients.saturated_fat_g.target).toBe(30); // male upper limit
    expect(stats.alcohol_units_per_week).toBe(7);
    expect(stats.food_groups).toEqual({ vegetables: 2 });
  });

  it("works out the week's training and sets per muscle, and the load against the four weeks it ends", () => {
    const gym = sampleExercise({ name: "Bench", activity: "gym", category: "strength", sets: 4, kcal: 200, duration_min: 45,
      muscles: [{ muscle: "chest", role: "primary" }, { muscle: "triceps", role: "secondary" }] });
    for (const date of ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]) log(db, date, { exercises: [gym] });
    log(db, "2026-09-10", { exercises: [sampleExercise({ activity: "running", kcal: 400, duration_min: 40 })] });
    const t = computeStats(db, profile, "2026-10-04", MONDAY.toISOString()).training;
    expect(t).toMatchObject({
      sessions_per_week: 4, minutes_per_week: 180, active_kcal_per_week: 800, training_days_last_7: 4, longest_streak: 4,
      sets_per_muscle: { chest: 16, triceps: 8 }, dates: ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"],
    });
    // The run on 10 September is outside the week, but inside the four weeks the load is judged against.
    expect(t.by_activity).toEqual([{ activity: "gym", sessions: 4, minutes: 180, kcal: 800 }]);
    expect(t.load_ratio).toBe(2.67); // 800 kcal this week against 300 a week on average: a sharp rise
  });

  it("says nothing it can't know: no food, no training", () => {
    const stats = computeStats(db, profile, "2026-10-04", MONDAY.toISOString());
    expect(stats).toMatchObject({ days_logged: 0, food_days: 0, protein_g_per_kg: 0 });
    expect(stats.nutrients.kcal).toEqual({ average: 0, target: null });
    expect(stats.training.load_ratio).toBeNull();
  });
});

describe("weeklySeries", () => {
  it("averages each finished Monday-to-Sunday week, skipping empty weeks and the week under way", () => {
    log(db, "2026-09-14", { foods: [sampleFood({ kcal: 1800, protein_g: 120, fibre_g: 20 })] }); // week of 14 Sep
    log(db, "2026-09-16", { foods: [sampleFood({ kcal: 2200, protein_g: 160, fibre_g: 30 })] });
    log(db, "2026-09-30", { exercises: [sampleExercise({ activity: "running", kcal: 400, duration_min: 40 })] }); // week of 28 Sep
    log(db, "2026-10-05", { foods: [sampleFood({ kcal: 5000 })] }); // this week: not finished
    const weeks = weeklySeries(db, profile, TODAY, MONDAY.toISOString(), 52);
    expect(weeks.map((w) => w.week_start)).toEqual(["2026-09-14", "2026-09-28"]);
    expect(weeks[0]).toMatchObject({ food_days: 2, kcal: 2000, protein_g: 140, fibre_g: 25, sessions: 0 });
    expect(weeks[1]).toMatchObject({ food_days: 0, kcal: 0, sessions: 1, minutes: 40, active_kcal: 400, by_activity: [{ activity: "running", sessions: 1, minutes: 40, kcal: 400 }] });
  });

  it("goes back at most the number of weeks asked", () => {
    days(db, 60);
    expect(weeklySeries(db, profile, TODAY, MONDAY.toISOString(), 4).map((w) => w.week_start)).toEqual(["2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28"]);
  });
});

describe("loggedDays", () => {
  it("counts days with anything logged, ever", () => {
    days(db, 3);
    log(db, "2025-01-01", { foods: [sampleFood()] });
    expect(loggedDays(db)).toBe(4);
  });
});

describe("the report's schema", () => {
  it("is closed everywhere and free of constraints structured outputs can't take", () => {
    const text = JSON.stringify(reportJsonSchema());
    expect(text.match(/"type":"object"/g)?.length).toBe(text.match(/"additionalProperties":false/g)?.length);
    expect(text).not.toMatch(/minItems|maxItems|minLength|maxLength|"\$schema"/);
    expect(InsightReportSchema.parse(REPORT)).toEqual(REPORT);
  });
});

describe("ensureWeeklyInsight", () => {
  const deps = (ai: ReturnType<typeof fakeAi> | null, overrides: Partial<{ now: Date; dailyCallCap: number }> = {}) => ({
    sql: db, profile: getProfile(db) as Profile, ai, now: MONDAY, dailyCallCap: 200, ...overrides,
  });

  it("waits for seven days of data, without calling Claude", async () => {
    days(db, 6);
    const ai = fakeAi([], []);
    expect(await ensureWeeklyInsight(deps(ai))).toBe("collecting");
    expect(ai.structuredRequests).toHaveLength(0);
  });

  it("writes as the person's companion", async () => {
    days(db, 14);
    saveProfile(db, makeProfile({ companion: "meringa" }), MONDAY.toISOString());
    const ai = fakeAi([], [jsonReply(REPORT)]);
    expect(await ensureWeeklyInsight(deps(ai))).toBe("written");
    expect(ai.structuredRequests[0].system).toBe(insightsInstructions("meringa"));
    expect(ai.structuredRequests[0].system).toContain("You are Meringa, the coach of the Zabaione app");
  });

  it("writes the week's analysis from the numbers, in the person's language, and counts the call", async () => {
    days(db, 14);
    saveProfile(db, makeProfile({ language: "it" }), MONDAY.toISOString());
    const ai = fakeAi([], [jsonReply(REPORT)]);
    expect(await ensureWeeklyInsight(deps(ai))).toBe("written");
    const [request] = ai.structuredRequests;
    expect(request.system).toBe(INSIGHTS_INSTRUCTIONS);
    expect(request.prompt).toContain("Write in Italian.");
    expect(request.prompt).toContain('"period_start":"2026-09-28","period_end":"2026-10-04"');
    expect(request.prompt).toContain('Week before, daily averages and weekly training (JSON): {"week_start":"2026-09-21"');
    expect(request.schema).toEqual(reportJsonSchema());
    expect(latestInsight(db)).toMatchObject({ week_start: TODAY, language: "it", report: REPORT });
    expect(callsOn(db, TODAY)).toBe(1);
  });

  it("gives the person's goals and the week's foods, each food once with how often it was logged", async () => {
    days(db, 14);
    saveProfile(db, makeProfile({ about: { focus: ["skin", "build_muscle"], skin_goals: ["glow"], sports: ["gym"], sessions_week: 3 } }), MONDAY.toISOString());
    log(db, "2026-10-03", { foods: [sampleFood({ name: "Salmon" }), sampleFood({ name: "salmon" })] });
    const ai = fakeAi([], [jsonReply(REPORT)]);
    expect(await ensureWeeklyInsight(deps(ai))).toBe("written");
    const { prompt } = ai.structuredRequests[0];
    expect(prompt).toContain('Goals (JSON): {"body_goal":"lose 0.5 kg a week","focus":["skin","build_muscle"],"skin":{"goals":["glow"],"type":null,"triggers":[]},"sports":["gym"],"sessions_week":3}');
    expect(prompt).toMatch(/Foods eaten \(JSON\): \[\{"name":"Eggs","times":\d+\},\{"name":"Salmon","times":2\}\]/);
    expect(latestInsight(db)?.report.goals?.[0]).toMatchObject({ kind: "build_muscle", helped: ["Eggs"] });
  });

  it("writes this week's report again, once, when it was written before the goals section", async () => {
    days(db, 14);
    const ai = fakeAi([], [jsonReply(REPORT), jsonReply(REPORT)]);
    expect(await ensureWeeklyInsight(deps(ai))).toBe("written");
    const { goals: _goals, ...old } = REPORT;
    db.update(insights).set({ report: old }).run();
    expect(await ensureWeeklyInsight(deps(ai))).toBe("written");
    expect(await ensureWeeklyInsight(deps(ai))).toBe("current");
    expect(ai.structuredRequests).toHaveLength(2);
  });

  it("writes once a week, again when the language changes, and anew the next Monday", async () => {
    days(db, 14);
    const ai = fakeAi([], [jsonReply(REPORT), jsonReply(REPORT), jsonReply(REPORT)]);
    expect(await ensureWeeklyInsight(deps(ai))).toBe("written");
    expect(await ensureWeeklyInsight(deps(ai, { now: new Date("2026-10-09T07:00:00.000Z") }))).toBe("current");
    saveProfile(db, makeProfile({ language: "de" }), MONDAY.toISOString());
    expect(await ensureWeeklyInsight(deps(ai))).toBe("written");
    expect(await ensureWeeklyInsight(deps(ai, { now: new Date("2026-10-12T07:00:00.000Z") }))).toBe("written");
    expect(ai.structuredRequests).toHaveLength(3);
    expect(latestInsight(db)?.week_start).toBe("2026-10-12");
  });

  it("is off without the coach, and waits while the day's cap is used up", async () => {
    days(db, 14);
    expect(await ensureWeeklyInsight(deps(null))).toBe("off");
    recordRun(db, { messageId: "m", date: TODAY, model: null, calls: 5, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, nowIso: MONDAY.toISOString() });
    const ai = fakeAi([], []);
    expect(await ensureWeeklyInsight(deps(ai, { dailyCallCap: 5 }))).toBe("capped");
    expect(ai.structuredRequests).toHaveLength(0);
  });

  it("stores nothing when Claude fails, refuses or answers off-schema, and still counts the call", async () => {
    days(db, 14);
    const ai = fakeAi([], [new AiError("api_error", "overloaded"), stopWith("refusal"), jsonReply({ headline: "half" })]);
    for (let i = 0; i < 3; i++) expect(await ensureWeeklyInsight(deps(ai))).toBe("failed");
    expect(latestInsight(db)).toBeNull();
    expect(callsOn(db, TODAY)).toBe(3);
  });

  it("writes one analysis however many ask at once", async () => {
    days(db, 14);
    const ai = fakeAi([], [jsonReply(REPORT)]);
    const outcomes = await Promise.all([ensureWeeklyInsight(deps(ai)), ensureWeeklyInsight(deps(ai))]);
    expect(outcomes).toEqual(["written", "written"]);
    expect(ai.structuredRequests).toHaveLength(1);
  });
});

describe("GET /api/insights", () => {
  let ctx: TestApp | undefined;
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
  });
  const get = () => ctx!.app.inject({ method: "GET", url: "/api/insights", headers: ctx!.headers });

  it("says how many days are logged until there are seven", async () => {
    ctx = await testApp({ now: MONDAY });
    expect((await get()).statusCode).toBe(409);
    saveProfile(ctx.db, makeProfile(), MONDAY.toISOString());
    days(ctx.db, 6);
    expect((await get()).json()).toEqual({ status: "collecting", data_days: 6, required_days: 7, next_update: "2026-10-12", insight: null });
  });

  it("starts the week's analysis when it is due, and shows it once written", async () => {
    const ai = fakeAi([], [jsonReply(REPORT)]);
    ctx = await testApp({ now: MONDAY, ai });
    saveProfile(ctx.db, makeProfile(), MONDAY.toISOString());
    days(ctx.db, 14);
    expect((await get()).json()).toMatchObject({ status: "pending", insight: null });
    await expect.poll(async () => (await get()).json().status).toBe("ready");
    const view = (await get()).json();
    expect(view.insight).toMatchObject({ week_start: TODAY, report: REPORT, stats: { food_days: 7 }, previous: { food_days: 7, kcal: 2000 } });
    expect(ai.structuredRequests).toHaveLength(1);
  });

  it("shows the numbers alone when the coach is off", async () => {
    ctx = await testApp({ now: MONDAY, ai: null });
    saveProfile(ctx.db, makeProfile(), MONDAY.toISOString());
    days(ctx.db, 14);
    expect((await get()).json()).toMatchObject({ status: "off", insight: { report: null, stats: { food_days: 7 } } });
  });
});

describe("past reports", () => {
  let ctx: TestApp | undefined;
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
  });

  it("keeps every week's report, lists them newest first with their tally, and opens any of them", async () => {
    const ai = fakeAi([], [jsonReply(REPORT), jsonReply({ ...REPORT, headline: "Second week." })]);
    ctx = await testApp({ now: MONDAY, ai });
    saveProfile(ctx.db, makeProfile(), MONDAY.toISOString());
    days(ctx.db, 21);
    const deps = (now: Date) => ({ sql: ctx!.db, profile: getProfile(ctx!.db) as Profile, ai, now, dailyCallCap: 200 });
    await ensureWeeklyInsight(deps(MONDAY));
    await ensureWeeklyInsight(deps(new Date("2026-10-12T07:00:00.000Z")));

    const history = insightsHistory(ctx.db, getProfile(ctx.db) as Profile, MONDAY);
    expect(history.reports).toEqual([
      { week_start: "2026-10-12", period_start: "2026-10-05", period_end: "2026-10-11", headline: "Second week.", tally: { good: 1, watch: 1, act: 1 } },
      { week_start: "2026-10-05", period_start: "2026-09-28", period_end: "2026-10-04", headline: REPORT.headline, tally: { good: 1, watch: 1, act: 1 } },
    ]);
    expect(history.weeks.map((w) => w.week_start)).toEqual(["2026-09-14", "2026-09-21", "2026-09-28"]);

    const route = await ctx.app.inject({ method: "GET", url: "/api/insights/history", headers: ctx.headers });
    expect(route.json().reports).toHaveLength(2);
    const old = await ctx.app.inject({ method: "GET", url: "/api/insights/2026-10-05", headers: ctx.headers });
    expect(old.json()).toMatchObject({ week_start: "2026-10-05", report: REPORT, stats: { period_end: "2026-10-04" }, previous: { week_start: "2026-09-21" } });
    expect((await ctx.app.inject({ method: "GET", url: "/api/insights/2026-01-05", headers: ctx.headers })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: "/api/insights/nope", headers: ctx.headers })).statusCode).toBe(400);
  });
});

describe("runInsights", () => {
  it("writes each person's analysis when due, and leaves alone anyone without a profile", async () => {
    const ai = fakeAi([], [jsonReply(REPORT)]);
    const ctx = await testApp({ now: MONDAY, ai });
    try {
      saveProfile(ctx.db, makeProfile(), MONDAY.toISOString());
      days(ctx.db, 14);
      ctx.storeOf("guest@example.com"); // a folder, no profile
      const lines: unknown[] = [];
      const log = { info: (...args: unknown[]) => lines.push(args), error: (...args: unknown[]) => lines.push(args) };
      await runInsights({ people: ctx.people, ai, ownerKey: ctx.people.keys()[0], callCaps: { owner: 200, guest: 60 }, log: log as never }, () => MONDAY);
      expect(ai.structuredRequests).toHaveLength(1);
      expect(latestInsight(ctx.db)?.week_start).toBe(TODAY);
    } finally {
      await ctx.close();
    }
  });
});
