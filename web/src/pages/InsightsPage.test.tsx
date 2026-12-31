import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/index.tsx";
import type { InsightReport, InsightStats, InsightsHistory, InsightsOverview, InsightsWeather, OverviewDay, WeekPoint } from "../shared.ts";
import { jsonResponse, mockFetch, renderWithProviders } from "../test/render.tsx";
import { InsightsPage, loadWord, nutrientLevel } from "./InsightsPage.tsx";

const STATS: InsightStats = {
  period_start: "2026-09-28", period_end: "2026-10-04", days_logged: 7, food_days: 6,
  nutrients: {
    kcal: { average: 1980, target: 2100 }, protein_g: { average: 140, target: 144 }, carbs_g: { average: 210, target: 230 },
    fat_g: { average: 70, target: 70 }, fibre_g: { average: 18, target: 30 }, saturated_fat_g: { average: 28, target: 30 },
    sugars_g: { average: 70, target: 90 }, salt_g: { average: 7.5, target: 6 }, fluid_ml: { average: 900, target: 2000 },
  },
  protein_g_per_kg: 1.8, alcohol_units_per_week: 4, food_groups: { vegetables: 2, fruit: 1.2, legumes: 0.5 },
  training: {
    sessions_per_week: 3.5, minutes_per_week: 210, active_kcal_per_week: 1450, by_activity: [{ activity: "tennis", sessions: 8, minutes: 480 }],
    sets_per_muscle: { chest: 12 }, training_days_last_7: 3, longest_streak: 3, load_ratio: 1.05,
    dates: ["2026-09-29", "2026-10-01", "2026-10-03"],
  },
  signals: { days: 18, levels: { salt: "high", vitamin_d_ug: "low" } },
};
const REPORT: InsightReport = {
  headline: "Steady weeks: protein is on target, fibre is short.",
  nutrition: { summary: "You eat close to your calories.", findings: [{ title: "Fibre is low", detail: "18 g a day against 30 g.", severity: "act", foods: ["Oats", "Lentils"] }] },
  training: { summary: "Tennis twice a week.", findings: [{ title: "No strength work", detail: "No sets logged.", severity: "watch", foods: [] }] },
  recovery: { status: "balanced", detail: "Load is steady." },
  focus: ["Add a pear to lunch."],
  goals: [
    { kind: "skin", title: "Skin glow", status: "watch", detail: "Oily fish once, added sugar 40 g a day.", helped: ["Salmon", "Blueberries"], next: ["Walnuts", "Less juice"] },
  ],
};
const point = (week_start: string, kcal: number, sessions: number): WeekPoint => ({
  week_start, food_days: 6, kcal, kcal_target: 2100, protein_g: 140, protein_target: 144, protein_g_per_kg: 1.7, carbs_g: 210, carbs_target: 230, fat_g: 70, fat_target: 70,
  saturated_fat_g: 22, saturated_fat_max: 30, fibre_g: 20, fibre_target: 30, sugars_g: 60, sugars_max: 90, salt_g: 6, salt_max: 6, alcohol_units: 2, sessions, minutes: 200, active_kcal: 1400,
  by_activity: sessions > 0 ? [{ activity: "tennis", sessions: 2, minutes: 120, kcal: 900 }, { activity: "gym", sessions: sessions - 2, minutes: 80, kcal: 500 }] : [],
});
const PREVIOUS = point("2026-09-21", 2100, 2);
const ready = {
  status: "ready", data_days: 20, required_days: 7, next_update: "2026-10-12",
  insight: { week_start: "2026-10-05", generated_at: "2026-10-05T07:23:00Z", stats: STATS, report: REPORT, previous: PREVIOUS },
};
const HISTORY: InsightsHistory = {
  reports: [
    { week_start: "2026-10-05", period_start: "2026-09-28", period_end: "2026-10-04", headline: REPORT.headline, tally: { good: 0, watch: 1, act: 1 } },
    { week_start: "2026-09-28", period_start: "2026-09-21", period_end: "2026-09-27", headline: "An older week.", tally: { good: 2, watch: 0, act: 0 } },
  ],
  weeks: [PREVIOUS, point("2026-09-28", 1980, 3.5)],
};
const OLDER = { week_start: "2026-09-28", generated_at: "2026-09-28T07:00:00Z", stats: { ...STATS, period_start: "2026-09-21", period_end: "2026-09-27" }, report: { ...REPORT, headline: "An older week." }, previous: null };

const day = (date: string, score: number | null, extra: Partial<OverviewDay> = {}): OverviewDay => ({
  date, logged: score !== null, kcal: score === null ? 0 : 2050, protein_g: score === null ? 0 : 130, fibre_g: 22, plants: 5, training_min: 45, alcohol_units: 0, score, ...extra,
});
const DAYS = ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-26", "2026-09-27", "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"];
const OVERVIEW: InsightsOverview = {
  days: DAYS.map((d, i) => (i === 2 ? day(d, null) : i === 5 ? day(d, 1, { alcohol_units: 3, training_min: 0 }) : day(d, i % 2 ? 5 : 3))),
  logged_days: 13, streak: 9,
  shape: {
    period_start: "2026-09-28", period_end: "2026-10-04",
    week: { kcal: 1, protein: 1.05, fibre: 0.7, plants: 0.8, training: 1.2, dry: 1 },
    average: { kcal: 1, protein: 0.8, fibre: 0.9, plants: 0.8, training: 0.9, dry: 1 },
    best: { kcal: 1, protein: 1, fibre: 1, plants: 1, training: 1, dry: 1 }, best_start: "2026-08-03",
  },
  gains: [
    { week_start: "2026-09-07", protein_g_per_kg: 1.3, minutes: 90 },
    { week_start: "2026-09-14", protein_g_per_kg: 1.5, minutes: 200 },
    { week_start: "2026-09-21", protein_g_per_kg: 1.7, minutes: 150 },
    { week_start: "2026-09-28", protein_g_per_kg: 1.9, minutes: 260 },
  ],
  drinks: {
    day_afters: 5, other_days: 60,
    after: { kcal: 2400, sugars_g: 70, protein_g: 110, training_min: 10 },
    usual: { kcal: 2050, sugars_g: 40, protein_g: 130, training_min: 40 },
  },
};

const WEATHER: InsightsWeather = {
  status: "ready",
  place: { name: "London", country: "England, United Kingdom", latitude: 51.51, longitude: -0.13 },
  days: 60,
  buckets: [
    { kind: "sunny", days: 20, minutes: 52 },
    { kind: "cloudy", days: 25, minutes: 41 },
    { kind: "rain", days: 13, minutes: 21 },
    { kind: "cold", days: 2, minutes: 10 },
  ],
  rain_effect: -0.55,
  ahead: [
    { date: "2026-10-05", sky: "rain", tmax: 8, plan: "gym" },
    { date: "2026-10-06", sky: "sun", tmax: 11, plan: "run" },
    { date: "2026-10-07", sky: "cloud", tmax: 10, plan: "walk" },
    { date: "2026-10-08", sky: "sun", tmax: 9, plan: "run" },
    { date: "2026-10-09", sky: "rain", tmax: 7, plan: "rest" },
    { date: "2026-10-10", sky: "cloud", tmax: 6, plan: "gym" },
    { date: "2026-10-11", sky: "snow", tmax: 1, plan: "rest" },
  ],
  best: "2026-10-06",
};

/** The tab's addresses: this week, the overview, the weather, the history, and one past week. */
function serve(view: unknown, overview: unknown = OVERVIEW, weather: unknown = { status: "no_place" }) {
  return mockFetch((url) =>
    url.endsWith("/api/insights/overview")
      ? jsonResponse(overview)
      : url.endsWith("/api/insights/weather")
        ? jsonResponse(weather)
      : url.endsWith("/api/insights/history")
        ? jsonResponse(HISTORY)
        : url.endsWith("/api/insights/2026-09-28")
          ? jsonResponse(OLDER)
          : jsonResponse(view),
  );
}

/** Opens the newest report from its card on the overview. */
async function openLatest() {
  fireEvent.click(await screen.findByRole("button", { name: /This week's report/ }));
}

describe("InsightsPage", () => {
  it("shows the days logged until there are seven", async () => {
    serve({ status: "collecting", data_days: 6, required_days: 7, next_update: "2026-10-12", insight: null });
    renderWithProviders(<InsightsPage />);
    expect(await screen.findByText("Your weekly analysis is on its way")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "6 / 7 days");
  });

  it("says the first analysis is being written", async () => {
    serve({ status: "pending", data_days: 7, required_days: 7, next_update: "2026-10-12", insight: null });
    renderWithProviders(<InsightsPage />);
    expect(await screen.findByText(/Your first analysis is being written\./)).toHaveAttribute("role", "status");
  });

  it("shows the week's analysis: headline, numbers, meters, findings with their severity in words, recovery and focus", async () => {
    serve(ready);
    renderWithProviders(<InsightsPage />);
    await openLatest();
    expect(await screen.findByText(REPORT.headline)).toBeInTheDocument();
    expect(screen.getByText("28 Sept – 4 Oct")).toBeInTheDocument();
    expect(screen.getByText("Next report 12 October")).toBeInTheDocument();
    // Calories are a meter, not a big-number tile (2026-11-03); its colour is the nutrient's and its word sits beside it.
    expect(screen.getByRole("meter", { name: "Calories" }).getAttribute("aria-valuetext")).toMatch(/^1,980 \/ 2,100 kcal, /);
    expect(screen.getByText("1 to change")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Training" })).toHaveTextContent("Training load: Steady");
    expect(screen.getByRole("list", { name: "Days with training" }).children).toHaveLength(7);
    const nutrition = screen.getByRole("region", { name: "Nutrition" });
    expect(within(nutrition).getByRole("meter", { name: "Salt (limit)" })).toHaveAttribute("aria-valuetext", "7.5 / 6 g, Worth changing");
    expect(within(nutrition).getByText("Fibre is low").closest("li")).toHaveTextContent("Worth changing");
    expect(within(nutrition).getByText("Lentils")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Recovery" })).toHaveTextContent("Balanced");
    expect(screen.getByRole("region", { name: "This week" })).toHaveTextContent("Add a pear to lunch.");
    const goals = screen.getByRole("region", { name: "Your goals" });
    expect(within(goals).getByText("Skin glow").closest("li")).toHaveTextContent("Keep an eye on");
    expect(within(goals).getByText("Helped").parentElement).toHaveTextContent("HelpedSalmonBlueberries");
    expect(within(goals).getByText("Next week").parentElement).toHaveTextContent("Next weekWalnutsLess juice");
  });

  it("shows the week's food quality: the split, the foods pulling it down and one swap", async () => {
    const quality = { bands: { great: 41, good: 25, fair: 20, poor: 14 }, good_pct: 66, scored_pct: 95, good_pct_before: 60, culprits: [{ name: "Nutella toast", times: 3, kcal: 960, band: "poor" as const }, { name: "Bacon", times: 2, kcal: 460, band: "poor" as const }] };
    serve({ ...ready, insight: { ...ready.insight, stats: { ...STATS, quality }, report: { ...REPORT, quality_tip: "Swap one Nutella toast for ricotta and honey." } } });
    renderWithProviders(<InsightsPage />);
    await openLatest();
    const section = await screen.findByRole("region", { name: "Food quality" });
    expect(section).toHaveTextContent("66%great or good+6 vs the week before");
    expect(within(section).getByRole("img", { name: "Great 41%, Good 25%, Fair 20%, Poor 14%" })).toBeInTheDocument();
    expect(within(section).getByText("Nutella toast").closest("li")).toHaveTextContent("Nutella toast ×3Poor");
    expect(section).toHaveTextContent("Swap one Nutella toast for ricotta and honey.");
  });

  it("leaves the goals out of a report written before them", async () => {
    const { goals: _goals, ...old } = REPORT;
    serve({ ...ready, insight: { ...ready.insight, report: old } });
    renderWithProviders(<InsightsPage />);
    await openLatest();
    expect(await screen.findByText(REPORT.headline)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Your goals" })).toBeNull();
    // Reports from before quality have no quality numbers: no section.
    expect(screen.queryByRole("region", { name: "Food quality" })).toBeNull();
  });

  it("shows the numbers alone when the coach is off", async () => {
    serve({ ...ready, status: "off", insight: { ...ready.insight, report: null } });
    renderWithProviders(<InsightsPage />);
    expect(await screen.findByText("Zabaione is switched off, so here are the numbers on their own.")).toBeInTheDocument();
    await openLatest();
    expect(await screen.findByRole("meter", { name: "Fibre" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Recovery" })).toBeNull();
  });
});

describe("the overview", () => {
  it("glows the new report until it is opened, then steps back through older ones", async () => {
    localStorage.removeItem("insights-report-seen");
    serve(ready);
    const { unmount } = renderWithProviders(<InsightsPage />);
    const hero = await screen.findByRole("button", { name: /This week's report/ });
    expect(hero).toHaveClass("pet-glow");
    expect(hero).toHaveTextContent("0/2 going well");
    fireEvent.click(hero);
    const earlier = await screen.findByRole("button", { name: "Earlier report" });
    await expect.poll(() => (earlier as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(earlier);
    expect(await screen.findByText("An older week.")).toBeInTheDocument();
    expect(screen.getByText("Past report")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Insights" }));
    expect(await screen.findByRole("button", { name: /This week's report/ })).not.toHaveClass("pet-glow");
    unmount();
    localStorage.removeItem("insights-report-seen");
  });

  it("colours the half-year grid by score or by one metric and shows a day's numbers on tap", async () => {
    serve(ready);
    renderWithProviders(<InsightsPage />);
    const grid = await screen.findByRole("region", { name: "Half a year" });
    expect(grid).toHaveTextContent("13 days logged · 9-day streak");
    // The last logged day is picked to start with.
    expect(within(grid).getByRole("status")).toHaveTextContent("Sunday 4 Oct2,050 kcal · 130 g protein · 45 min training · 5 plants5/5");
    fireEvent.click(within(grid).getByRole("button", { name: /^Saturday 26 Sept/ }));
    expect(within(grid).getByRole("status")).toHaveTextContent("2,050 kcal · 130 g protein · rest day · 5 plants · 3 units1/5");
    fireEvent.click(within(grid).getByRole("button", { name: /^Wednesday 23 Sept/ }));
    expect(within(grid).getByRole("status")).toHaveTextContent("Nothing logged");
    const protein = within(grid).getByRole("button", { name: "Protein" });
    fireEvent.click(protein);
    expect(protein).toHaveAttribute("aria-pressed", "true");
  });

  it("names the week's shape and compares it with the average or the best week", async () => {
    serve(ready);
    renderWithProviders(<InsightsPage />);
    const shape = await screen.findByRole("region", { name: "Your week's shape" });
    expect(shape).toHaveTextContent("The Gym Rat");
    expect(within(shape).getByRole("img")).toHaveAttribute("aria-label", "Calories 100%, Protein 105%, Fibre 70%, Plants 80%, Training 120%, Alcohol-free 100%");
    expect(shape).toHaveTextContent("More training and protein, less fibre than your 4-week average.");
    fireEvent.click(within(shape).getByRole("button", { name: /Best week/ }));
    expect(shape).toHaveTextContent("Your best week (3 Aug) had more fibre.");
  });

  it("puts the gains quadrant and the day after drinking in Discoveries", async () => {
    serve(ready);
    renderWithProviders(<InsightsPage />);
    const found = await screen.findByRole("region", { name: "Discoveries" });
    expect(found).toHaveTextContent("Big training, protein on point.");
    expect(within(found).getByRole("img")).toHaveAttribute("aria-label", "Protein vs training load GAINS ERA");
    fireEvent.click(within(found).getByRole("tab", { name: "Drinks" }));
    expect(found).toHaveTextContent("5 days after drinking vs 60 other days");
    expect(within(found).getByText("Sugars").closest("li")).toHaveTextContent("+75%");
    expect(within(found).getByText("Protein").closest("li")).toHaveTextContent("−15%");
  });

  it("shows only the weather until there is enough for gains and drinks, and asks for a town first", async () => {
    serve(ready, { ...OVERVIEW, gains: OVERVIEW.gains.slice(0, 2), drinks: null, shape: null });
    renderWithProviders(<InsightsPage />);
    const found = await screen.findByRole("region", { name: "Discoveries" });
    expect(within(found).queryByRole("tab")).toBeNull();
    expect(await within(found).findByRole("link", { name: "Add your town" })).toHaveAttribute("href", "/settings/region");
    expect(screen.queryByRole("region", { name: "Your week's shape" })).toBeNull();
  });

  it("shows training by weather and plans the week ahead", async () => {
    serve(ready, OVERVIEW, WEATHER);
    renderWithProviders(<InsightsPage />);
    const found = await screen.findByRole("region", { name: "Discoveries" });
    fireEvent.click(within(found).getByRole("tab", { name: "Weather" }));
    expect(await within(found).findByText("Rain is your kryptonite")).toBeInTheDocument();
    const rows = within(found).getByRole("list", { name: "Training minutes a day by weather" });
    expect(within(rows).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual([
      "Sunny: 52 minutes a day over 20 days",
      "Cloudy: 41 minutes a day over 25 days",
      "Rain: 21 minutes a day over 13 days",
      "Cold <5°: not enough days yet",
    ]);
    expect(within(found).getByRole("listitem", { name: "Tuesday: sunny, 11 °C, Run" })).toHaveClass("raised-sm");
    expect(found).toHaveTextContent("Tuesday looks best for training outside: dry and 11 °C.");
    expect(found).toHaveTextContent("London · weather by Open-Meteo");
  });

  it("lists the older reports, which open on tap", async () => {
    serve(ready);
    renderWithProviders(<InsightsPage />);
    const past = await screen.findByRole("region", { name: "Past reports" });
    expect(within(past).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(past).getByText("An older week."));
    expect(await screen.findByText("Past report")).toBeInTheDocument();
    expect(await screen.findByText("An older week.")).toBeInTheDocument();
  });
});

describe("judging the numbers", () => {
  it("judges targets, bands and limits each their own way", () => {
    expect(nutrientLevel({ average: 2000, target: 2100 }, "near")).toBe("good");
    expect(nutrientLevel({ average: 2500, target: 2100 }, "near")).toBe("watch");
    expect(nutrientLevel({ average: 18, target: 30 }, "goal")).toBe("act");
    expect(nutrientLevel({ average: 6, target: 6 }, "limit")).toBe("good");
    expect(nutrientLevel({ average: 7, target: 6 }, "limit")).toBe("watch");
    expect(nutrientLevel({ average: 300, target: 2000 }, "drink")).toBe("watch");
  });

  it("names the training load", () => {
    expect([null, 0.5, 1, 1.4, 2].map((r) => loadWord(r, en))).toEqual(["No training", "Easing off", "Steady", "Rising", "Sharp rise"]);
  });
});
