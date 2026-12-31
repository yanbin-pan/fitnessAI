import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Composer } from "../components/Composer.tsx";
import { en } from "../i18n/index.tsx";
import type { Product } from "../shared.ts";
import { dayView, entry } from "../test/fixtures.ts";
import { jsonResponse, mockFetch, renderWithProviders } from "../test/render.tsx";
import { portionsOf } from "./Scanner.tsx";

const YOGHURT: Product = {
  barcode: "5201054017325", name: "Greek yoghurt 0%", brand: "Fage", unit: "g", serving_g: 170, pack_g: 170, beverage: false, drink: null, source: "off",
  per_100: { kcal: 54, protein_g: 10.3, carbs_g: 3.5, fat_g: 0, fibre_g: 0, saturated_fat_g: 0, sugars_g: 3.3, added_sugars_g: null, salt_g: 0.11, alcohol_pct: 0, micros: [] },
  quality: { nutriscore: "a", nova: 1, additives: [], organic: false },
};
const GRANOLA: Product = { ...YOGHURT, quality: null, barcode: "5010029000016", name: "Crunchy oat granola", brand: "Jordans", serving_g: 40, pack_g: 750, per_100: { ...YOGHURT.per_100, kcal: 455, protein_g: 9, carbs_g: 68, fat_g: 15, fibre_g: 8 } };

describe("portionsOf", () => {
  it("offers the serving, half and whole pack and 100 g, without repeats", () => {
    expect(portionsOf(GRANOLA, en).map((p) => [p.label, p.grams])).toEqual([["1 serving (40 g)", 40], ["½ pack (375 g)", 375], ["1 pack (750 g)", 750], ["100 g", 100]]);
    expect(portionsOf(YOGHURT, en).map((p) => p.label)).toEqual(["1 serving (170 g)", "100 g"]);
  });
});

describe("Composer: barcode scanning", () => {
  it("offers the scanner in place of Send while the message box is empty", async () => {
    renderWithProviders(<Composer date="2026-10-03" />);
    expect(screen.getByRole("button", { name: "Scan a barcode" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    await userEvent.type(screen.getByRole("textbox", { name: "Message Zabaione" }), "eggs");
    expect(screen.queryByRole("button", { name: "Scan a barcode" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("looks up a typed barcode, gathers two products and logs them as one entry with no coach", async () => {
    const logged = entry({ id: "44444444-4444-4444-8444-444444444444", source: "barcode" });
    const fetch = mockFetch((url) =>
      url === `/api/products/${YOGHURT.barcode}` ? jsonResponse(YOGHURT)
      : url === `/api/products/${GRANOLA.barcode}` ? jsonResponse(GRANOLA)
      : jsonResponse({ entry: logged, day: dayView() }, 201),
    );
    renderWithProviders(<Composer date="2026-10-03" />);
    await userEvent.click(screen.getByRole("button", { name: "Scan a barcode" }));
    // jsdom has no camera: the scanner asks for the number instead.
    expect(await screen.findByText(en.scan.noCamera)).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Barcode number" }), YOGHURT.barcode);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("Greek yoghurt 0%")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "1 serving (170 g)" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("92")).toBeInTheDocument();
    const chip = screen.getByRole("button", { name: /Quality score 96 out of 100, Great/ });
    await userEvent.click(chip);
    expect(chip).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Nutri-Score A")).toBeInTheDocument();
    expect(screen.getByText("Unprocessed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Scan another" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Barcode number" }), GRANOLA.barcode);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("Crunchy oat granola")).toBeInTheDocument();
    // No Nutri-Score, no number: the chip stays away.
    expect(screen.queryByRole("button", { name: /Quality score/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Log all (2)" }));
    expect(await screen.findByText("Logged 2 items")).toBeInTheDocument();
    const [url, init] = fetch.mock.calls.at(-1)!;
    expect(url).toBe("/api/products/log");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      date: "2026-10-03",
      items: [{ barcode: YOGHURT.barcode, grams: 170, quantity: "1 serving (170 g)" }, { barcode: GRANOLA.barcode, grams: 40, quantity: "1 serving (40 g)" }],
    });
    expect(fetch.mock.calls.some(([u]) => u === "/api/messages")).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Scan a barcode" })).toBeNull();
  });

  it("offers the label or a description when the product isn't known", async () => {
    mockFetch(() => jsonResponse({ error: "not_found" }, 404));
    renderWithProviders(<Composer date="2026-10-03" />);
    await userEvent.click(screen.getByRole("button", { name: "Scan a barcode" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Barcode number" }), "8004030112417");
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("Not in the database yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Snap the nutrition label/ }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Zabaione" })).toHaveValue("Nutrition label, barcode 8004030112417: "));
  });
});
