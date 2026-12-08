import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { dayView, entry, exerciseItem, foodItem } from "../test/fixtures.ts";
import { QueryWrapper, jsonResponse, mockFetch } from "../test/render.tsx";
import { HOLD_MS, SETTLE_MS } from "./BadgeMerge.tsx";
import { ActivitiesCard, activityGroups } from "./ActivitiesCard.tsx";

const tennis = entry({ id: "e1", logged_at: "2026-10-03T19:10:00.000Z", foods: [], exercises: [exerciseItem({ id: "x1", name: "Tennis singles", kcal: 787.5, duration_min: 90, met: 7.3, assumption: "Singles, general recreational play" })] });
const gym = entry({
  id: "e2", logged_at: "2026-10-03T19:20:00.000Z", foods: [],
  exercises: [
    exerciseItem({ id: "x2", name: "Bench press", category: "strength", activity: "gym", kcal: 100, duration_min: 20, met: 5, sets: 4, reps: 8, weight_kg: 60 }),
    exerciseItem({ id: "x3", name: "Rows", category: "strength", activity: "gym", kcal: 120, duration_min: 20, met: 5, sets: 4, reps: 10, weight_kg: 50 }),
  ],
});
const kite = entry({ id: "e3", logged_at: "2026-10-03T19:30:00.000Z", foods: [], exercises: [exerciseItem({ id: "x4", name: "Kitesurfing", activity: "kitesurfing", kcal: 900, duration_min: 120, met: 9, distance_km: 25 })] });
const breakfast = entry({ id: "e0", foods: [foodItem()] });

describe("activityGroups", () => {
  it("makes one badge per activity per entry, in time order", () => {
    const groups = activityGroups(dayView({ entries: [breakfast, tennis, gym, kite] }));
    expect(groups.map((g) => [g.activity, Math.round(g.kcal), g.items.length])).toEqual([["tennis", 788, 1], ["gym", 220, 2], ["kitesurfing", 900, 1]]);
  });
});

describe("ActivitiesCard", () => {
  it("isn't there on a day without exercise", () => {
    const { container } = render(<ActivitiesCard view={dayView({ entries: [breakfast] })} onEdit={() => {}} />, { wrapper: QueryWrapper });
    expect(container).toBeEmptyDOMElement();
  });

  it("shows each activity's badge with its kcal, floating on the page rather than in a card", () => {
    render(<ActivitiesCard view={dayView({ entries: [tennis, gym, kite] })} onEdit={() => {}} />, { wrapper: QueryWrapper });
    const card = screen.getByRole("region", { name: "Activity" });
    expect(card).not.toHaveClass("raised");
    // The day's total is in the summary's exercise line, not repeated here.
    expect(within(card).queryByText("1,908 kcal")).toBeNull();
    expect(within(card).getByRole("button", { name: "Tennis singles, 788 kcal" })).toHaveTextContent("788");
    expect(within(card).getByRole("button", { name: "Bench press, Rows, 220 kcal" })).toBeInTheDocument();
  });

  it("opens one activity's details at a time, and closes them again", async () => {
    render(<ActivitiesCard view={dayView({ entries: [tennis, gym, kite] })} onEdit={() => {}} />, { wrapper: QueryWrapper });
    const tennisBadge = screen.getByRole("button", { name: "Tennis singles, 788 kcal" });
    await userEvent.click(tennisBadge);
    expect(tennisBadge).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("region", { name: "Tennis details" });
    expect(within(panel).getByText("90 min · 788 kcal · MET 7.3")).toBeInTheDocument();
    expect(within(panel).getByText("Singles, general recreational play")).toBeInTheDocument();
    expect(within(panel).getByText("19:10")).toBeInTheDocument(); // the test setup pins the clock to UTC

    await userEvent.click(screen.getByRole("button", { name: "Bench press, Rows, 220 kcal" }));
    expect(tennisBadge).toHaveAttribute("aria-expanded", "false");
    const gymPanel = screen.getByRole("region", { name: "Gym details" });
    expect(within(gymPanel).getByText("20 min · 100 kcal · MET 5 · 4 × 8 × 60 kg")).toBeInTheDocument();
    expect(within(gymPanel).getByText("20 min · 120 kcal · MET 5 · 4 × 10 × 50 kg")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Bench press, Rows, 220 kcal" }));
    expect(screen.queryByRole("region", { name: "Gym details" })).toBeNull();
  });

  it("shows a distance when there is one, and Edit opens the entry", async () => {
    const onEdit = vi.fn();
    render(<ActivitiesCard view={dayView({ entries: [kite] })} onEdit={onEdit} />, { wrapper: QueryWrapper });
    await userEvent.click(screen.getByRole("button", { name: "Kitesurfing, 900 kcal" }));
    expect(screen.getByText("120 min · 900 kcal · MET 9 · 25 km")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledWith(kite);
  });
});

describe("merging sport badges", () => {
  const run = entry({ id: "e4", logged_at: "2026-10-03T07:00:00.000Z", foods: [], exercises: [exerciseItem({ id: "x5", name: "Run", activity: "running", kcal: 300 })] });

  it("gives an entry merged from several sports one badge, led by the one that burned the most", () => {
    const mixed = entry({ id: "e5", foods: [], exercises: [...gym.exercises, exerciseItem({ id: "x6", name: "Run", activity: "running", kcal: 400 })] });
    expect(activityGroups(dayView({ entries: [mixed] })).map((g) => [g.activity, g.others, Math.round(g.kcal)])).toEqual([["running", ["gym"], 620]]);
  });

  it("merges a held badge dropped on another, and offers Undo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetch = mockFetch((url) => {
        if (url.endsWith("/api/entries/merge")) return jsonResponse({ entry: { ...run, exercises: [...run.exercises, ...gym.exercises] }, day: dayView({ entries: [run] }) });
        return jsonResponse({ day: dayView({ entries: [run, gym] }) });
      });
      render(<ActivitiesCard view={dayView({ entries: [run, gym] })} onEdit={() => {}} />, { wrapper: QueryWrapper });
      const held = screen.getByRole("button", { name: "Bench press, Rows, 220 kcal" });
      act(() => {
        held.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 }));
      });
      act(() => {
        vi.advanceTimersByTime(HOLD_MS + 10);
      });
      act(() => {
        document.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 2, clientY: 2 }));
      });
      act(() => {
        document.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS + 10);
      });
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      const [url, init] = fetch.mock.calls[0];
      expect(String(url)).toContain("/api/entries/merge");
      expect(JSON.parse(String(init?.body))).toEqual({ ids: ["e2", "e4"] });
      const undo = await screen.findByRole("button", { name: /Merged/ });
      await act(async () => {
        undo.click();
      });
      await waitFor(() => expect(String(fetch.mock.calls[1][0])).toContain("/api/entries/e4/unmerge"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("a short tap still opens the badge instead", async () => {
    const fetch = mockFetch(() => jsonResponse({}));
    render(<ActivitiesCard view={dayView({ entries: [run, gym] })} onEdit={() => {}} />, { wrapper: QueryWrapper });
    await userEvent.click(screen.getByRole("button", { name: "Run, 300 kcal" }));
    expect(screen.getByRole("region", { name: "Running details" })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});
