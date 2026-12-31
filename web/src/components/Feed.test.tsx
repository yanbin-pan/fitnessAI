import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render as rtlRender, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dayLabel } from "../format.ts";
import { en } from "../i18n/index.tsx";
import type { ChatMessage, SeenTip } from "../shared.ts";
import { useDraft } from "./drafts.ts";
import { dayView, entry, exerciseItem, foodItem, message } from "../test/fixtures.ts";
import { HOLD_MS, SETTLE_MS } from "./BadgeMerge.tsx";
import { Feed, buildFeed, newestCoachRow } from "./Feed.tsx";
import type { FeedItem } from "./Feed.tsx";

// Entry cards ask for the frequent items (for their stars), so each render gets a query client and an empty list.
function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: Providers });
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ items: [], suggestions: [] }), { headers: { "content-type": "application/json" } }))));
});

const rowId = (item: FeedItem) => (item.kind === "entry" ? item.entry.id : item.kind === "tip" ? item.tip.id : item.message.id);

describe("buildFeed", () => {
  const coachEntry = entry({ id: "e1", logged_at: "2026-10-03T08:00:00.000Z", source: "coach" });
  const manual = entry({ id: "e2", logged_at: "2026-10-03T09:00:00.000Z" });
  const question = message({ id: "m1", created_at: "2026-10-03T07:59:00.000Z" });
  const reply = message({ id: "m2", role: "assistant", status: null, created_at: "2026-10-03T08:00:05.000Z", cards: [{ type: "entry", id: "e1" }], reply_to: "m1" });
  const view = dayView({ entries: [coachEntry, manual], messages: [question, reply] });

  it("keeps coach-created entries under their reply and lists manual entries on their own", () => {
    expect(buildFeed(view, false).map(rowId)).toEqual(["m1", "m2", "e2"]);
  });

  it("puts the day's tips where they were shown, and leaves them out of Log only and other days", () => {
    const tips: SeenTip[] = [
      { id: "drinks", date: "2026-10-03", seen_at: "2026-10-03T08:30:00.000Z", vars: {} },
      { id: "training", date: "2026-10-02", seen_at: "2026-10-02T08:30:00.000Z", vars: {} },
    ];
    expect(buildFeed(view, false, tips).map(rowId)).toEqual(["m1", "m2", "drinks", "e2"]);
    expect(buildFeed(view, true, tips).map(rowId)).toEqual(["e1", "e2"]);
    expect(newestCoachRow(view, false, null, tips)).toBe("tip-drinks");
  });

  it("shows only entries, in time order, in log-only mode", () => {
    expect(buildFeed(view, true).map(rowId)).toEqual(["e1", "e2"]);
  });
});

describe("newestCoachRow", () => {
  const question = message({ id: "m1", created_at: "2026-10-03T07:59:00.000Z" });
  const reply = message({ id: "m2", role: "assistant", status: null, text: "Logged.", created_at: "2026-10-03T08:00:05.000Z" });

  it("is the latest reply with words, the greeting before any, or the row waiting on a reply", () => {
    expect(newestCoachRow(dayView({ messages: [question, reply] }), false, "Morning!")).toBe("m2");
    expect(newestCoachRow(dayView({ messages: [] }), false, "Morning!")).toBe("greeting");
    expect(newestCoachRow(dayView({ messages: [reply, { ...question, id: "m3", status: "pending", created_at: "2026-10-03T09:00:00.000Z" }] }), false, null)).toBe("working-m3");
  });

  it("is none in Log only, or when the coach has said nothing", () => {
    expect(newestCoachRow(dayView({ messages: [question, reply] }), true, "Morning!")).toBeNull();
    expect(newestCoachRow(dayView({ messages: [] }), false, null)).toBeNull();
  });
});

describe("Feed", () => {
  it("explains a failed message and offers Retry", async () => {
    const onRetry = vi.fn();
    const failed = message({ id: "m9", status: "failed", error_code: "timeout" });
    render(<Feed view={dayView({ messages: [failed] })} logOnly={false} onRetry={onRetry} />);
    expect(screen.getByText(/Zabaione took too long/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("m9");
  });

  it("shows the companion's reaction on your bubble", () => {
    render(<Feed view={dayView({ messages: [message({ id: "m1", reaction: "🙌" }), message({ id: "m2", text: "bread" })] })} logOnly={false} onRetry={vi.fn()} />);
    expect(screen.getByRole("img", { name: "Zabaione reacted 🙌" })).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: /reacted/ })).toHaveLength(1);
  });

  it("offers Undo for what a reply logged, but not for older entries it corrected", async () => {
    const onUndo = vi.fn();
    const logged = entry({ id: "new", message_id: "m1", source: "coach" });
    const corrected = entry({ id: "old", message_id: "m0", source: "coach", edited: true });
    const reply = message({ id: "m2", role: "assistant", status: null, reply_to: "m1", cards: [{ type: "entry", id: "new" }, { type: "entry", id: "old" }] });
    render(<Feed view={dayView({ entries: [logged, corrected], messages: [message({ id: "m1" }), reply] })} logOnly={false} onRetry={vi.fn()} onUndo={onUndo} />);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith(["new"]);
  });

  it("offers Undo on a card a reply only corrected, while the server keeps what it was before", async () => {
    const onUndo = vi.fn();
    const corrected = entry({ id: "old", message_id: "m0", source: "regular", edited: true });
    const reply = message({ id: "m2", role: "assistant", status: null, reply_to: "m1", cards: [{ type: "entry", id: "old" }], reverts: ["old"] });
    render(<Feed view={dayView({ entries: [corrected], messages: [message({ id: "m1" }), reply] })} logOnly={false} onRetry={vi.fn()} onUndo={onUndo} />);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith([], "m2");
  });

  it("offers Undo on a card logged from the frequent items, but not on one added by hand", async () => {
    const onUndo = vi.fn();
    const tapped = entry({ id: "tap", source: "regular", foods: [foodItem({ id: "f-tap", name: "Porridge" })] });
    const manual = entry({ id: "hand", source: "manual", foods: [foodItem({ id: "f-hand", name: "Apple" })] });
    render(<Feed view={dayView({ entries: [tapped, manual] })} logOnly={false} onRetry={vi.fn()} onUndo={onUndo} />);
    const undos = screen.getAllByRole("button", { name: "Undo" });
    expect(undos).toHaveLength(1);
    await userEvent.click(undos[0]);
    expect(onUndo).toHaveBeenCalledWith(["tap"]);
  });

  it("shows what a reply logged for an earlier day, says which day, and offers Undo for it", async () => {
    const onUndo = vi.fn();
    // "Yesterday I had two eggs": the entry is dated 2 Oct, so it is not in 3 Oct's own entries.
    const backDated = entry({ id: "back", date: "2026-10-02", message_id: "m1", source: "coach", foods: [foodItem({ id: "f-back", name: "Scrambled eggs" })] });
    const reply = message({ id: "m2", role: "assistant", status: null, reply_to: "m1", cards: [{ type: "entry", id: "back" }] });
    render(<Feed view={dayView({ linked_entries: [backDated], messages: [message({ id: "m1" }), reply] })} logOnly={false} onRetry={vi.fn()} onUndo={onUndo} />);
    expect(screen.getByText("Scrambled eggs")).toBeInTheDocument();
    expect(screen.getByText("Logged to Yesterday")).toBeInTheDocument();
    expect(screen.queryByText("Entry removed")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith(["back"]);
  });

  it("labels a linked entry by its distance from today, not from the day on screen", () => {
    // Viewing 1 Oct while it is 3 Oct, a reply says "yesterday": 30 Sep, which is not "Yesterday" to the reader.
    const backDated = entry({ id: "back", date: "2026-09-30", message_id: "m1", source: "coach", foods: [foodItem({ id: "f-back", name: "Scrambled eggs" })] });
    const reply = message({ id: "m2", date: "2026-10-01", role: "assistant", status: null, reply_to: "m1", cards: [{ type: "entry", id: "back" }] });
    const view = dayView({ date: "2026-10-01", today: "2026-10-03", linked_entries: [backDated], messages: [message({ id: "m1", date: "2026-10-01" }), reply] });
    render(<Feed view={view} logOnly={false} onRetry={vi.fn()} />);
    expect(screen.getByText(`Logged to ${dayLabel("2026-09-30", "2026-10-03", en)}`)).toBeInTheDocument();
    expect(screen.queryByText("Logged to Yesterday")).not.toBeInTheDocument();
  });

  it("disables Retry for the message that is being retried, and for no other", () => {
    const failed = (id: string, createdAt: string) => message({ id, status: "failed", error_code: "timeout", created_at: createdAt });
    const view = dayView({ messages: [failed("m8", "2026-10-03T07:08:00.000Z"), failed("m9", "2026-10-03T07:09:00.000Z")] });
    render(<Feed view={view} logOnly={false} onRetry={vi.fn()} retrying="m9" />);
    const [first, second] = screen.getAllByRole("button", { name: "Retry" });
    expect(first).toBeEnabled();
    expect(second).toBeDisabled();
  });

  it("shows a message's photos, and a placeholder for one that can't load", () => {
    const [a, b] = ["a".repeat(32), "b".repeat(32)];
    render(<Feed view={dayView({ messages: [message({ text: "lunch", photo_ids: [a, b] })] })} logOnly={false} onRetry={() => {}} />);
    const first = screen.getByRole("img", { name: "Photo 1" });
    expect(first).toHaveAttribute("src", `/api/photos/${a}`);
    expect(screen.getByRole("img", { name: "Photo 2" })).toHaveAttribute("src", `/api/photos/${b}`);
    fireEvent.error(first);
    expect(screen.getByText("Photo unavailable")).toBeInTheDocument();
  });

  it("shows an exercise's sport as its icon", () => {
    const kite = entry({ foods: [], exercises: [exerciseItem({ name: "Kite session", activity: "kitesurfing" })] });
    render(<Feed view={dayView({ entries: [kite] })} logOnly={false} onRetry={() => {}} />);
    expect(screen.getByRole("img", { name: "Kitesurfing" })).toBeInTheDocument();
  });

  it("says when an entry came from a photo, and shows a meal's macros", () => {
    render(<Feed view={dayView({ entries: [entry({ source: "photo" })] })} logOnly={false} onRetry={() => {}} />);
    expect(screen.getByText("from photo")).toBeInTheDocument();
    expect(screen.getByText("P 10 · C 50 · F 6 · Fib 5")).toBeInTheDocument();
  });

  it("explains that a day before the chat window has no conversation", () => {
    const past = dayView({ date: "2026-09-29", today: "2026-10-03", entries: [entry({ date: "2026-09-29" })] });
    const { rerender } = render(<Feed view={past} logOnly={false} onRetry={() => {}} />);
    expect(screen.getByText("Chats are kept for today and the 3 days before.")).toBeInTheDocument();
    rerender(<Feed view={dayView({ entries: [entry()] })} logOnly={false} onRetry={() => {}} />);
    expect(screen.queryByText("Chats are kept for today and the 3 days before.")).toBeNull();
    // A day inside the window keeps its chat, even one with no messages yet.
    rerender(<Feed view={dayView({ date: "2026-09-30", today: "2026-10-03", entries: [entry({ date: "2026-09-30" })] })} logOnly={false} onRetry={() => {}} />);
    expect(screen.queryByText("Chats are kept for today and the 3 days before.")).toBeNull();
  });

  it("keeps quiet about the chat window while the day still has its conversation, and in Log only", () => {
    const earlier = { date: "2026-10-01", today: "2026-10-03" };
    const logged = entry({ date: "2026-10-01" });
    const { rerender } = render(<Feed view={dayView({ ...earlier, entries: [logged], messages: [message({ date: "2026-10-01" })] })} logOnly={false} onRetry={() => {}} />);
    expect(screen.queryByText("Chats are kept for today and the 3 days before.")).toBeNull();
    rerender(<Feed view={dayView({ ...earlier, entries: [logged] })} logOnly={true} onRetry={() => {}} />);
    expect(screen.queryByText("Chats are kept for today and the 3 days before.")).toBeNull();
  });

  it("invites a message or a photo when today is empty", () => {
    render(<Feed view={dayView()} logOnly={false} onRetry={() => {}} />);
    expect(screen.getByText("Nothing logged yet. Tell Zabaione what you ate or did, or send a photo.")).toBeInTheDocument();
    expect(screen.queryByText("Chats are kept for today and the 3 days before.")).toBeNull();
  });

  it("explains an empty day before the window too, and invites a chat on an empty one inside it", () => {
    const { rerender } = render(<Feed view={dayView({ date: "2026-09-29", today: "2026-10-03" })} logOnly={false} onRetry={() => {}} />);
    expect(screen.getByText("Nothing logged this day.")).toBeInTheDocument();
    expect(screen.getByText("Chats are kept for today and the 3 days before.")).toBeInTheDocument();
    rerender(<Feed view={dayView({ date: "2026-10-01", today: "2026-10-03" })} logOnly={false} onRetry={() => {}} />);
    expect(screen.getByText(/Tell Zabaione what you ate/)).toBeInTheDocument();
  });

  it("gives food a meal's icon and macros, and an exercise only its sport", () => {
    const meal = entry({ id: "meal", exercises: [exerciseItem({ id: "x-gym", name: "Row machine", activity: "gym" })] });
    const tennis = entry({ id: "tennis", foods: [], exercises: [exerciseItem()] });
    render(<Feed view={dayView({ entries: [meal, tennis] })} logOnly={false} onRetry={() => {}} />);
    // One sport badge, for the exercise-only entry; the entry with food and a workout shows a meal, not Gym.
    expect(screen.getAllByRole("img").map((icon) => icon.getAttribute("aria-label"))).toEqual(["Tennis"]);
    // One macros line, for the entry with food.
    expect(screen.getAllByText(/^P \d+ · C \d+ · F \d+ · Fib \d+$/)).toHaveLength(1);
  });

  it("adds up a meal's foods before rounding its macros to whole grams", () => {
    const half = { protein_g: 10.4, carbs_g: 20.4, fat_g: 5.4, fibre_g: 2.4 };
    const meal = entry({ foods: [foodItem({ id: "f1", ...half }), foodItem({ id: "f2", ...half })] });
    render(<Feed view={dayView({ entries: [meal] })} logOnly={false} onRetry={() => {}} />);
    // 20.8, 40.8 and 10.8 round to 21, 41 and 11; rounding each food first would give 20, 40 and 10.
    expect(screen.getByText("P 21 · C 41 · F 11 · Fib 5")).toBeInTheDocument();
  });

  it("still shows a message when an older server leaves photo_ids out", () => {
    const older = { ...message({ text: "porridge" }), photo_ids: undefined } as unknown as ChatMessage;
    render(<Feed view={dayView({ messages: [older] })} logOnly={false} onRetry={() => {}} />);
    expect(screen.getByText("porridge")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("shows a tip with its numbers, and Try it puts its question in the composer", async () => {
    const tip: SeenTip = { id: "close-day", date: "2026-10-03", seen_at: "2026-10-03T16:00:00.000Z", vars: { kcal: 620, protein_g: 41 } };
    render(<Feed view={dayView()} logOnly={false} onRetry={() => {}} tips={[tip]} />);
    expect(screen.getByText(en.tips.closeDay("620", "41"))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `${en.tips.tryIt}: ${en.tips.asks["close-day"]}` }));
    // The composer reads the same draft store.
    expect(renderHook(() => useDraft("2026-10-03")).result.current.text).toBe(en.tips.asks["close-day"]);
  });

  it("names the low vitamins of a vitamin tip, and offers no Try it on a past day", () => {
    const tip: SeenTip = { id: "vitamin-gaps", date: "2026-10-02", seen_at: "2026-10-02T16:00:00.000Z", vars: { nutrients: ["iron_mg", "folate_ug"] } };
    render(<Feed view={dayView({ date: "2026-10-02" })} logOnly={false} onRetry={() => {}} tips={[tip]} />);
    expect(screen.getByText(en.tips.vitaminGaps("Iron and Folate", 2))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: new RegExp(en.tips.tryIt) })).toBeNull();
  });
});

describe("blood sugar on the feed", () => {
  const pasta = foodItem({ name: "Pasta", carbs_g: 90, protein_g: 10, fibre_g: 2 });
  const salad = foodItem({ id: "f2", name: "Salad", carbs_g: 5, protein_g: 2, fibre_g: 3, groups: [{ group: "vegetables", portions: 1 }] });
  const walk = exerciseItem({ name: "Walk", activity: "walking", duration_min: 15 });
  const glucose = { focus: true, unit: "mgdl" as const, readings: [
    { id: "r1", date: "2026-10-03", taken_at: "2026-10-03T13:30:00.000Z", mmol: 7.88, context: "after_meal" as const, message_id: "m1" },
  ] };

  it("marks carb-heavy meals with or without a partner, walks after them, and readings under the coach's reply", () => {
    const alone = entry({ id: "e1", logged_at: "2026-10-03T08:00:00.000Z", foods: [pasta] });
    const paired = entry({ id: "e2", logged_at: "2026-10-03T12:00:00.000Z", foods: [pasta, salad] });
    const walked = entry({ id: "e3", logged_at: "2026-10-03T12:40:00.000Z", foods: [], exercises: [walk] });
    const reply = message({ id: "m2", role: "assistant", status: null, created_at: "2026-10-03T13:31:00.000Z", reply_to: "m1", text: "Noted." });
    render(<Feed view={dayView({ entries: [alone, paired, walked], messages: [message({ id: "m1", text: "glicemia 142", created_at: "2026-10-03T13:30:00.000Z" }), reply], glucose })} logOnly={false} onRetry={vi.fn()} />);
    expect(screen.getByText(en.glucose.chipAlone)).toBeInTheDocument();
    expect(screen.getByText(en.glucose.chipPartner)).toBeInTheDocument();
    expect(screen.getAllByText(en.glucose.chipWalked)).toHaveLength(1);
    expect(screen.getByText("142 mg/dL")).toBeInTheDocument();
  });

  it("shows no chips while blood sugar features are off", () => {
    render(<Feed view={dayView({ entries: [entry({ foods: [pasta] })] })} logOnly={false} onRetry={vi.fn()} />);
    expect(screen.queryByText(en.glucose.chipAlone)).not.toBeInTheDocument();
  });
});

describe("merging cards by hand", () => {
  it("merges a card held and dropped on another card of the day, and offers Undo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const pasta = entry({ id: "e1", logged_at: "2026-10-03T12:00:00.000Z", source: "barcode", foods: [foodItem({ id: "f1", name: "Pasta" })] });
      const sauce = entry({ id: "e2", logged_at: "2026-10-03T12:01:00.000Z", source: "barcode", foods: [foodItem({ id: "f2", name: "Tomato sauce" })] });
      const calls: string[] = [];
      vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url} ${init?.body ?? ""}`);
        const body = String(url).endsWith("/api/entries/merge")
          ? { entry: { ...pasta, foods: [...pasta.foods, ...sauce.foods] }, day: dayView({ entries: [{ ...pasta, foods: [...pasta.foods, ...sauce.foods] }] }) }
          : String(url).includes("/unmerge") ? { day: dayView({ entries: [pasta, sauce] }) } : { items: [], suggestions: [] };
        return Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
      }));
      render(<Feed view={dayView({ entries: [pasta, sauce] })} logOnly onRetry={() => {}} onEdit={() => {}} />);
      const held = screen.getByText("Tomato sauce").closest("button")!.parentElement!;
      act(() => {
        held.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 }));
      });
      act(() => {
        vi.advanceTimersByTime(HOLD_MS + 10);
      });
      act(() => {
        // jsdom lays everything out at 0,0, so the finger is over the other card.
        document.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 0, clientY: 0 }));
        document.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      });
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS + 10);
      });
      await waitFor(() => expect(calls.some((c) => c.startsWith("POST /api/entries/merge"))).toBe(true));
      expect(calls.find((c) => c.startsWith("POST /api/entries/merge"))).toContain('{"ids":["e2","e1"]}');
      const undo = await screen.findByRole("button", { name: "Undo" });
      await act(async () => {
        undo.click();
      });
      await waitFor(() => expect(calls.some((c) => c.includes("/api/entries/e1/unmerge"))).toBe(true));
    } finally {
      vi.useRealTimers();
    }
  });
});
