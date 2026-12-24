import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { TodayPage } from "../pages/TodayPage.tsx";
import { showRepeated } from "../repeat.ts";
import { dayView, entry, foodItem } from "../test/fixtures.ts";
import { jsonResponse, mockFetch, renderWithProviders } from "../test/render.tsx";

const porridge = entry({ id: "e1", date: "2026-10-02", logged_at: "2026-10-02T07:10:00.000Z" });
const yesterday = dayView({ date: "2026-10-02", today: "2026-10-03", entries: [porridge] });

function renderDay(date: string) {
  return renderWithProviders(<TodayPage />, { route: `/day/${date}`, path: "/day/:date" });
}

/** Serves `view` for any day, answers a copy with one new entry on the asked day, and a delete with the day. */
function fakeServer(view = yesterday) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  mockFetch((url, init) => {
    const method = init?.method ?? (init?.body ? "POST" : "GET");
    if (method !== "GET") calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url === "/api/entries/copy") {
      const { date, copies } = JSON.parse(String(init?.body)) as { date: string; copies: { id: string }[] };
      const added = entry({ id: copies[0].id, date, foods: [foodItem({ id: "f9", name: "Porridge" })] });
      return jsonResponse({ entries: [added], day: { ...view, date, entries: [...(date === view.date ? view.entries : []), added] } }, 201);
    }
    if (method === "DELETE") return jsonResponse({ day: { ...view, entries: [] } });
    return jsonResponse(view);
  });
  return calls;
}

/** The sliding part of the card that names `name`. */
async function cardFor(name: string): Promise<HTMLElement> {
  const text = (await screen.findAllByText(name))[0];
  return text.closest("button")!.parentElement!.parentElement!;
}

function swipe(el: HTMLElement, dx: number) {
  fireEvent.pointerDown(el, { clientX: 100, clientY: 100, pointerId: 1, button: 0, pointerType: "touch" });
  for (let step = 1; step <= 5; step++) fireEvent.pointerMove(el, { clientX: 100 + (dx * step) / 5, clientY: 100, pointerId: 1, pointerType: "touch" });
  fireEvent.pointerUp(el, { clientX: 100 + dx, clientY: 100, pointerId: 1, pointerType: "touch" });
  fireEvent.click(el);
}

afterEach(() => act(() => showRepeated(null)));

describe("Swipe to repeat", () => {
  it("logs a meal again today with a swipe right, and Undo takes it back", async () => {
    const calls = fakeServer();
    renderDay("2026-10-02");
    swipe(await cardFor("Porridge"), 140);
    await waitFor(() => expect(calls.find((c) => c.url === "/api/entries/copy")?.body).toMatchObject({ date: "2026-10-03", copies: [{ from: "e1" }] }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const toast = await screen.findByRole("status");
    expect(toast).toHaveTextContent("Added to today");
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    const copyId = (calls[0].body as { copies: { id: string }[] }).copies[0].id;
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url === `/api/entries/${copyId}`)).toBe(true));
  });

  it("a short swipe right neither logs nor opens the sheet", async () => {
    const calls = fakeServer();
    renderDay("2026-10-02");
    swipe(await cardFor("Porridge"), 50);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a swipe left shows Copy to another day, with the last week's days", async () => {
    const calls = fakeServer();
    renderDay("2026-10-02");
    swipe(await cardFor("Porridge"), -120);
    await userEvent.click(screen.getByRole("button", { name: "Copy to another day" }));
    const days = screen.getByRole("group", { name: "Copy to another day" });
    expect(within(days).getAllByRole("button")).toHaveLength(7);
    await userEvent.click(within(days).getByRole("button", { name: "Copy to Thu 1 Oct" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/entries/copy")?.body).toMatchObject({ date: "2026-10-01" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Added to Thu 1 Oct");
  });

  it("deletes only on a second tap", async () => {
    const calls = fakeServer();
    renderDay("2026-10-02");
    swipe(await cardFor("Porridge"), -120);
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(calls).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Tap again to delete" }));
    await waitFor(() => expect(calls).toEqual([{ url: "/api/entries/e1", method: "DELETE", body: null }]));
  });

  it("offers Again today in the entry's sheet too", async () => {
    const calls = fakeServer();
    renderDay("2026-10-02");
    await userEvent.click((await screen.findAllByText("Porridge"))[0].closest("button")!);
    const sheet = await screen.findByRole("dialog", { name: "Edit entry" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Again today" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/entries/copy")?.body).toMatchObject({ date: "2026-10-03" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
