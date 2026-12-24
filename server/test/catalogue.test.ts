import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { executeTool, newStaging } from "../src/coach/staging.ts";
import type { ToolContext } from "../src/coach/staging.ts";
import { createCatalogue, isItalian, withCatalogue, words } from "../src/products/catalogue.ts";
import type { Catalogue } from "../src/products/catalogue.ts";
import { labelFood } from "../src/products/label-match.ts";
import { TOOL_EGGS, logItemsInput, makeProfile, openTestDb, sampleFood } from "./helpers.ts";

const HEADER = [
  "code", "product_name", "generic_name", "brands", "product_quantity", "serving_quantity", "countries_tags", "categories_tags",
  "unique_scans_n", "energy-kj_100g", "energy-kcal_100g", "fat_100g", "saturated-fat_100g", "carbohydrates_100g", "sugars_100g",
  "fiber_100g", "proteins_100g", "salt_100g", "alcohol_100g", "calcium_100g",
];
type Row = Partial<Record<(typeof HEADER)[number], string>>;
const line = (row: Row) => HEADER.map((h) => row[h] ?? "").join("\t");

const ROWS: Row[] = [
  // Pan di Stelle: Italian prefix, not tagged Italy.
  { code: "8076809523448", product_name: "Pan di Stelle", brands: "Mulino Bianco,Barilla", countries_tags: "en:france", "energy-kcal_100g": "483", fat_100g: "20", "saturated-fat_100g": "3.6", carbohydrates_100g: "66", sugars_100g: "28", fiber_100g: "4", proteins_100g: "7.5", salt_100g: "0.43", product_quantity: "350", unique_scans_n: "900", calcium_100g: "0.1" },
  // Tortellini: tagged Italy, a foreign code.
  { code: "4000000000017", product_name: "Tortellini prosciutto crudo", brands: "Rana", countries_tags: "en:germany,en:italy", "energy-kcal_100g": "301", fat_100g: "10", carbohydrates_100g: "40", proteins_100g: "13", salt_100g: "1.2", unique_scans_n: "50" },
  // The same brand's sauce: the kcal check keeps it from standing in for the pasta.
  { code: "8001665700014", product_name: "Sugo al pomodoro", brands: "Rana", countries_tags: "en:italy", "energy-kcal_100g": "60", carbohydrates_100g: "8", unique_scans_n: "10" },
  // Beer in ml.
  { code: "8008440000016", product_name: "Birra Peroni", brands: "Peroni", countries_tags: "en:italy", categories_tags: "en:beverages,en:beers", "energy-kcal_100g": "39", alcohol_100g: "4.7", carbohydrates_100g: "3", product_quantity: "330" },
  // Not Italian: left out.
  { code: "5000000000017", product_name: "Digestive biscuits", brands: "McVitie's", countries_tags: "en:united-kingdom", "energy-kcal_100g": "480" },
  // No calories: left out.
  { code: "8000000000019", product_name: "Acqua", brands: "Levissima", countries_tags: "en:italy" },
];

async function* lines(rows: Row[]): AsyncGenerator<string> {
  yield HEADER.join("\t");
  for (const row of rows) yield line(row);
  yield "8000000000026\ttoo few cells";
}

let dir: string;
let catalogue: Catalogue;
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "catalogue-"));
  catalogue = createCatalogue(dir, { source: () => lines(ROWS) });
  await catalogue.refreshIfStale();
});
afterEach(() => {
  catalogue.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("Italian product catalogue", () => {
  it("keeps products sold in Italy or with an Italian prefix, with calories", () => {
    expect(isItalian("8076809523448", "en:france")).toBe(true);
    expect(isItalian("4000000000017", "en:germany,en:italy")).toBe(true);
    expect(isItalian("5000000000017", "en:united-kingdom")).toBe(false);
    expect(catalogue.byBarcode("8076809523448")?.brand).toBe("Mulino Bianco");
    expect(catalogue.byBarcode("8076809523448")?.per_100.micros).toEqual([{ nutrient: "calcium_mg", amount: 100 }]);
    expect(catalogue.byBarcode("5000000000017")).toBeNull();
    expect(catalogue.byBarcode("8000000000019")).toBeNull();
  });

  it("finds a product by brand and name, accents and filler words aside", () => {
    expect(words("Pàn di Stelle, 350 g")).toEqual(["pan", "stelle", "350"]);
    expect(catalogue.find("Mulino Bianco Pan di Stelle")?.code).toBe("8076809523448");
    expect(catalogue.find("Rana Tortellini al prosciutto crudo 250 g")?.code).toBe("4000000000017");
    expect(catalogue.find("Peroni")).toBeNull();
    expect(catalogue.find("Esselunga lasagne")).toBeNull();
  });

  it("is not rebuilt while fresh, and opens what is on disk", async () => {
    let calls = 0;
    const again = createCatalogue(dir, { source: () => (calls++, lines([])) });
    expect(again.ready()).toBe(true);
    await again.refreshIfStale();
    expect(calls).toBe(0);
    again.close();
  });

  it("answers a scan when Open Food Facts can't", async () => {
    const down = withCatalogue(async () => { throw new Error("503"); }, catalogue);
    expect((await down("8076809523448", new AbortController().signal))?.brand).toBe("Mulino Bianco");
    await expect(down("5000000000017", new AbortController().signal)).rejects.toThrow("503");
    const unknown = withCatalogue(async () => null, catalogue);
    expect((await unknown("4000000000017", new AbortController().signal))?.brand).toBe("Rana");
  });
});

describe("label values for coach-logged brands", () => {
  it("scales the label to the portion and says so", () => {
    const food = labelFood(sampleFood({ name: "Pan di Stelle", grams: 30, kcal: 150, assumption: "3 biscuits" }), "Mulino Bianco Pan di Stelle", catalogue, "it");
    expect(food.kcal).toBe(145);
    expect(food.carbs_g).toBe(19.8);
    expect(food.salt_g).toBe(0.13);
    expect(food.assumption).toBe("3 biscuits · Valori dall'etichetta di Mulino Bianco Pan di Stelle");
    // Sent back unchanged by update_entry: one note, not two.
    expect(labelFood(food, "Mulino Bianco Pan di Stelle", catalogue, "it").assumption).toBe(food.assumption);
  });

  it("keeps the estimate when the label is far off, the item unbranded or without grams", () => {
    const pasta = sampleFood({ grams: 250, kcal: 750 });
    expect(labelFood(pasta, "Rana sugo pomodoro", catalogue, "en")).toEqual(pasta);
    expect(labelFood(pasta, "", catalogue, "en")).toEqual(pasta);
    const noGrams = { ...pasta, grams: null };
    expect(labelFood(noGrams, "Rana Tortellini prosciutto crudo", catalogue, "en")).toEqual(noGrams);
    expect(labelFood(pasta, "Rana Tortellini prosciutto crudo", null, "en")).toEqual(pasta);
  });

  it("reads a drink's label per 100 ml", () => {
    const beer = labelFood(sampleFood({ grams: null, fluid_ml: 0, kcal: 140 }), "Birra Peroni", catalogue, "en");
    expect(beer.kcal).toBe(140);
    const measured = labelFood(sampleFood({ grams: null, fluid_ml: 330, kcal: 140 }), "Birra Peroni", catalogue, "en");
    expect(measured.kcal).toBe(129);
  });

  it("applies when the coach logs a branded item", () => {
    const db = openTestDb();
    try {
      const staging = newStaging();
      const ctx: ToolContext = {
        sql: db.db, profile: makeProfile(), messageId: "m", source: "coach", messageDate: "2026-10-03",
        sentAt: new Date("2026-10-03T11:58:00.000Z"), today: "2026-10-03", weightKg: () => 80, staging, newId: () => "e1", catalogue,
      };
      const tortellini = { ...TOOL_EGGS, name: "Tortellini", product: "Rana Tortellini prosciutto crudo", grams: 125, kcal: 400, assumption: "" };
      const outcome = executeTool("log_items", logItemsInput({ foods: [tortellini, TOOL_EGGS] }), ctx);
      expect(outcome.isError).toBe(false);
      expect(JSON.parse(outcome.content).foods).toEqual([{ name: "Tortellini", kcal: 376 }, { name: "Scrambled eggs", kcal: 180 }]);
      expect(staging.creates[0].foods[0]).not.toHaveProperty("product");
      expect(staging.creates[0].foods[0].protein_g).toBe(16.3);
    } finally {
      db.close();
    }
  });
});
