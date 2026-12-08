import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { insightsWeather, kindOf, planWeek, skyOf } from "../src/insights/weather.ts";
import { insertEntry } from "../src/log/entries.ts";
import { saveProfile } from "../src/profile/profile.ts";
import { addDays } from "../src/shared.ts";
import type { Place } from "../src/shared.ts";
import { openMeteo, parseDays, parsePlaces } from "../src/weather/openMeteo.ts";
import type { WeatherDay, WeatherSource } from "../src/weather/openMeteo.ts";
import { makeProfile, openTestDb, sampleEntry, sampleExercise, sampleFood, testApp } from "./helpers.ts";
import type { TestApp } from "./helpers.ts";

const NOW = new Date("2026-10-07T07:00:00.000Z");
const TODAY = "2026-10-07";
const LONDON: Place = { name: "London", country: "England, United Kingdom", latitude: 51.51, longitude: -0.13 };
const day = (date: string, code: number, tmax: number, precip_mm = 0): WeatherDay => ({ date, code, tmax, precip_mm });

type Db = ReturnType<typeof openTestDb>["db"];
function log(db: Db, date: string, minutes: number) {
  db.transaction((tx) =>
    insertEntry(tx, sampleEntry({ id: randomUUID(), date, logged_at: `${date}T12:00:00.000Z`, foods: [sampleFood()], exercises: minutes ? [sampleExercise({ duration_min: minutes })] : [] }), NOW.toISOString()),
  );
}

describe("weather kinds", () => {
  it("puts cold first, then rain, then sun or cloud", () => {
    expect(kindOf(day("d", 0, 3))).toBe("cold");
    expect(kindOf(day("d", 3, 12, 4))).toBe("rain");
    expect(kindOf(day("d", 61, 12))).toBe("rain");
    expect(kindOf(day("d", 1, 18))).toBe("sunny");
    expect(kindOf(day("d", 3, 18, 0.2))).toBe("cloudy");
    expect(skyOf(day("d", 73, 1))).toBe("snow");
  });
});

describe("planWeek", () => {
  it("trains outdoors on the best dry days without three in a row, in the gym when wet, and walks on the best dry rest day", () => {
    const week = [day("a", 61, 8, 5), day("b", 0, 13), day("c", 3, 10), day("d", 0, 15), day("e", 63, 7, 9), day("f", 2, 6), day("g", 61, 5, 3)];
    const { ahead, best } = planWeek(week, 3);
    expect(ahead.map((d) => d.plan)).toEqual(["rest", "run", "walk", "run", "rest", "run", "rest"]);
    expect(best).toBe("b");
    const wet = planWeek([day("a", 61, 8, 5), day("b", 63, 9, 3)], 2);
    expect(wet.ahead.map((d) => d.plan)).toEqual(["gym", "gym"]);
    expect(wet.best).toBeNull();
  });
});

describe("insightsWeather", () => {
  let test: ReturnType<typeof openTestDb>;
  let db: Db;
  beforeEach(() => {
    test = openTestDb();
    db = test.db;
  });
  afterEach(() => test.close());

  it("averages training minutes by kind of weather on logged days and compares rain with dry days", () => {
    const weather: WeatherDay[] = [];
    for (let d = 1; d <= 20; d++) {
      const date = addDays(TODAY, -d);
      const wet = d % 2 === 0;
      weather.push(day(date, wet ? 61 : 0, 14, wet ? 5 : 0));
      if (d <= 12) log(db, date, wet ? 20 : 50);
    }
    for (let d = 0; d < 7; d++) weather.push(day(addDays(TODAY, d), d === 2 ? 0 : 61, 12, d === 2 ? 0 : 4));
    const result = insightsWeather(db, LONDON, TODAY, weather);
    if (result.status !== "ready") throw new Error("expected ready");
    expect(result.days).toBe(12);
    expect(result.buckets).toEqual([
      { kind: "sunny", days: 6, minutes: 50 },
      { kind: "cloudy", days: 0, minutes: 0 },
      { kind: "rain", days: 6, minutes: 20 },
      { kind: "cold", days: 0, minutes: 0 },
    ]);
    expect(result.rain_effect).toBe(-0.6);
    expect(result.ahead).toHaveLength(7);
    expect(result.ahead[0].date).toBe(TODAY);
    expect(result.best).toBe(addDays(TODAY, 2));
    expect(result.ahead[2].plan).toBe("run");
  });
});

describe("Open-Meteo", () => {
  it("reads places and days, and keeps a place's days for a while", async () => {
    expect(parsePlaces({ results: [{ name: "Milan", latitude: 45.46, longitude: 9.19, country: "Italy", admin1: "Lombardy" }, { name: 3 }] })).toEqual([
      { name: "Milan", country: "Lombardy, Italy", latitude: 45.46, longitude: 9.19 },
    ]);
    expect(parsePlaces({})).toEqual([]);
    expect(parseDays({ daily: { time: ["2026-10-01"], weather_code: [61], temperature_2m_max: [12.3], precipitation_sum: [null] } })).toEqual([
      { date: "2026-10-01", code: 61, tmax: 12.3, precip_mm: 0 },
    ]);
    let calls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ daily: { time: ["2026-10-01"], weather_code: [0], temperature_2m_max: [20], precipitation_sum: [0] } }));
    }) as typeof fetch;
    try {
      let clock = 0;
      const source = openMeteo(() => clock);
      await source.days(LONDON, AbortSignal.timeout(1000));
      await source.days(LONDON, AbortSignal.timeout(1000));
      expect(calls).toBe(1);
      clock = 4 * 60 * 60 * 1000;
      await source.days(LONDON, AbortSignal.timeout(1000));
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("weather routes", () => {
  let ctx: TestApp | undefined;
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
  });
  const source = (fail = false): WeatherSource => ({
    search: async (query) => {
      if (fail) throw new Error("down");
      return query === "Lon" ? [LONDON] : [];
    },
    days: async () => {
      if (fail) throw new Error("down");
      return [day(TODAY, 0, 14)];
    },
  });

  it("asks for a place, then serves the weather; says when Open-Meteo is down", async () => {
    ctx = await testApp({ now: NOW, ai: null, weather: source() });
    saveProfile(ctx.db, makeProfile(), NOW.toISOString());
    const get = () => ctx!.app.inject({ method: "GET", url: "/api/insights/weather", headers: ctx!.headers });
    expect((await get()).json()).toEqual({ status: "no_place" });
    saveProfile(ctx.db, { ...makeProfile(), place: LONDON }, NOW.toISOString());
    const ready = (await get()).json();
    expect(ready).toMatchObject({ status: "ready", place: LONDON, ahead: [{ date: TODAY, sky: "sun", plan: "run" }] });
    await ctx.close();
    ctx = await testApp({ now: NOW, ai: null, weather: source(true) });
    saveProfile(ctx.db, { ...makeProfile(), place: LONDON }, NOW.toISOString());
    expect((await ctx.app.inject({ method: "GET", url: "/api/insights/weather", headers: ctx.headers })).json()).toEqual({ status: "unavailable", place: LONDON });
  });

  it("searches cities once two letters are typed", async () => {
    ctx = await testApp({ now: NOW, ai: null, weather: source() });
    const search = (q: string) => ctx!.app.inject({ method: "GET", url: `/api/places?q=${q}&lang=it`, headers: ctx!.headers });
    expect((await search("L")).json()).toEqual({ places: [] });
    expect((await search("Lon")).json()).toEqual({ places: [LONDON] });
  });

  it("keeps the place on the profile", async () => {
    ctx = await testApp({ now: NOW, ai: null, weather: source() });
    const res = await ctx.app.inject({ method: "PUT", url: "/api/profile", headers: ctx.headers, payload: { ...makeProfile(), place: LONDON } });
    expect(res.statusCode).toBe(200);
    expect(res.json().profile.place).toEqual(LONDON);
  });
});

describe("planWeek spacing", () => {
  it("avoids three training days in a row while another day is free", () => {
    const week = [day("a", 0, 14), day("b", 0, 14), day("c", 0, 14), day("d", 61, 8, 4), day("e", 61, 8, 4), day("f", 61, 8, 4), day("g", 61, 8, 4)];
    expect(planWeek(week, 3).ahead.map((d) => d.plan)).toEqual(["run", "run", "walk", "gym", "rest", "rest", "rest"]);
  });
});
