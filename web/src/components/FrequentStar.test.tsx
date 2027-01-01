import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { entry, foodItem, regular } from "../test/fixtures.ts";
import { jsonResponse, mockFetch, renderWithProviders } from "../test/render.tsx";
import { EntryCard } from "./EntryCard.tsx";
import { FrequentStar, frequentName } from "./FrequentStar.tsx";

describe("the star on an entry card", () => {
  it("shows no star on a card that isn't saved", async () => {
    mockFetch(() => jsonResponse({ items: [], suggestions: [] }));
    renderWithProviders(<EntryCard entry={entry()} />);
    await screen.findByText("Porridge");
    await waitFor(() => expect(screen.queryByRole("button", { name: /Frequent/ })).not.toBeInTheDocument());
  });

  it("saves the entry to Frequent with one tap in its sheet", async () => {
    const fetch = mockFetch((url, init) => (init?.method === "PUT" ? jsonResponse({}) : jsonResponse({ items: [], suggestions: [] })));
    const logged = entry();
    renderWithProviders(<FrequentStar entry={logged} variant="action" />);
    const star = await screen.findByRole("button", { name: /^Save to Frequent: / });
    expect(star).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(star).toBeEnabled());
    await userEvent.click(star);
    await waitFor(() => expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(true));
    const [url, init] = fetch.mock.calls.find(([, i]) => i?.method === "PUT")!;
    expect(url).toMatch(/^\/api\/frequent\/[0-9a-f-]{36}$/);
    expect(JSON.parse(String(init?.body))).toMatchObject({ foods: logged.foods.map((f) => ({ name: f.name })), source_key: null });
  });

  it("is filled while a frequent item has the same items, and a tap removes that item", async () => {
    const logged = entry();
    const item = { id: "11111111-1111-4111-8111-111111111111", kind: "meal", name: "x", foods: logged.foods.map((f) => ({ ...regular().foods[0], name: f.name.toUpperCase() })), exercises: logged.exercises, kcal: 1, slot: "any", source_key: null, times_logged: 0, logged_today: false };
    const fetch = mockFetch((url, init) => (init?.method === "DELETE" ? new Response(null, { status: 204 }) : jsonResponse({ items: [item], suggestions: [] })));
    renderWithProviders(<EntryCard entry={logged} />);
    const star = await screen.findByRole("button", { name: /^Saved to Frequent: tap to remove: / });
    expect(star).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(star);
    await waitFor(() => expect(fetch.mock.calls.some(([u, init]) => u === `/api/frequent/${item.id}` && init?.method === "DELETE")).toBe(true));
  });
});

describe("frequentName", () => {
  const names = (...list: string[]) => entry({ foods: list.map((name, i) => foodItem({ id: `f${i}`, name })) });

  it("is the items by name while they fit", () => {
    expect(frequentName(names("Penne", "Parmesan"))).toBe("Penne, Parmesan");
  });

  it("shortens a merged card of long scanned names to fit the 100-character limit", () => {
    const merged = names("Barilla Penne Rigate n.73 pasta di semola", "Mutti Passata di pomodoro finissima 700g", "Parmigiano Reggiano DOP stagionato 24 mesi");
    const name = frequentName(merged);
    expect(name).toBe("Barilla Penne Rigate n.73 pasta di semola, Mutti Passata di pomodoro finissima 700g + 1");
    expect(name.length).toBeLessThanOrEqual(100);
    expect(frequentName(names("x".repeat(150), "y")).length).toBeLessThanOrEqual(100);
  });

  it("says so when a save is refused", async () => {
    mockFetch((url, init) => (init?.method === "PUT" ? jsonResponse({ error: "invalid_request" }, 400) : jsonResponse({ items: [], suggestions: [] })));
    renderWithProviders(<FrequentStar entry={names("Penne")} variant="action" />);
    const star = await screen.findByRole("button", { name: /^Save to Frequent: / });
    await waitFor(() => expect(star).toBeEnabled());
    await userEvent.click(star);
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn't work. Try again.");
  });
});
