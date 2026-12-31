import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { parseProduct } from "../src/products/off.ts";
import type { FoundProduct, ProductLookup } from "../src/products/off.ts";
import { saveProfile } from "../src/profile/profile.ts";
import { savePhoto } from "../src/photos/photos.ts";
import { fakeAi, textReply, toolCall } from "./fake-ai.ts";
import { fakeJpeg } from "./images.ts";
import { NOW, logItemsInput, makeProfile, testApp } from "./helpers.ts";
import type { TestApp } from "./helpers.ts";

const NOW_ISO = NOW.toISOString();
const YOGHURT = "5201054017325";
const GRANOLA = "5010029000016";

// An Open Food Facts record as their API sends it, trimmed to the fields asked for.
const RAW_YOGHURT = {
  product_name: "Total 0% Greek yoghurt",
  product_name_en: "Total 0% Greek yoghurt",
  product_name_it: "Yogurt greco Total 0%",
  lang: "en",
  brands: "Fage,Total",
  product_quantity: "170",
  product_quantity_unit: "g",
  serving_quantity: 170,
  categories_tags: ["en:dairies", "en:yogurts"],
  nutriments: {
    "energy-kcal_100g": 54, proteins_100g: 10.3, carbohydrates_100g: 3.5, fat_100g: 0, fiber_100g: 0,
    "saturated-fat_100g": 0, sugars_100g: 3.3, salt_100g: 0.11, calcium_100g: 0.11,
  },
};

function lookupOf(table: Record<string, FoundProduct | null | "down">) {
  const calls: string[] = [];
  const lookup: ProductLookup = async (barcode) => {
    calls.push(barcode);
    const found = table[barcode];
    if (found === "down") throw new Error("offline");
    return found ? structuredClone(found) : null;
  };
  return { lookup, calls };
}

describe("parseProduct", () => {
  it("keeps the quality facts: Nutri-Score, NOVA group, additives and an organic label", () => {
    const p = parseProduct({ ...RAW_YOGHURT, nutriscore_grade: "d", nova_group: 4, additives_tags: ["en:e250", "en:e322i", "en:not-an-additive"], labels_tags: ["en:eu-organic"] })!;
    expect(p.quality).toEqual({ nutriscore: "d", nova: 4, additives: ["e250", "e322i"], organic: true });
    expect(parseProduct(RAW_YOGHURT)!.quality).toBeNull();
  });

  it("reads nutrients per 100 g, names by language, serving and brand", () => {
    const p = parseProduct(RAW_YOGHURT)!;
    expect(p).toMatchObject({
      names: { en: "Total 0% Greek yoghurt", it: "Yogurt greco Total 0%", _: "Total 0% Greek yoghurt" },
      brand: "Fage", unit: "g", serving_g: 170, pack_g: 170, beverage: false, drink: null,
      per_100: { kcal: 54, protein_g: 10.3, carbs_g: 3.5, salt_g: 0.11, alcohol_pct: 0, added_sugars_g: null },
    });
    expect(p.per_100.micros).toEqual([{ nutrient: "calcium_mg", amount: 110 }]);
  });

  it("knows a beer by its category and alcohol, and takes kcal from kJ when that is all there is", () => {
    const p = parseProduct({ product_name: "Lager", categories_tags: ["en:beverages", "en:beers"], nutriments: { energy_100g: 180, alcohol_100g: 4.5 } })!;
    expect(p).toMatchObject({ unit: "ml", beverage: true, drink: "beer", per_100: { kcal: 43, alcohol_pct: 4.5 } });
  });

  it("has nothing to log without calories or a name", () => {
    expect(parseProduct({ product_name: "Mystery", nutriments: {} })).toBeNull();
    expect(parseProduct({ nutriments: { "energy-kcal_100g": 100 } })).toBeNull();
  });
});

describe("products by barcode", () => {
  let ctx: TestApp | undefined;
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
  });
  const req = (method: "GET" | "POST", url: string, payload?: object) => ctx!.app.inject({ method, url, headers: ctx!.headers, payload });

  async function setup(opts: { language?: "en" | "it" | "de"; ai?: ReturnType<typeof fakeAi> } = {}) {
    const yoghurt = parseProduct(RAW_YOGHURT)!;
    const granola = parseProduct({ product_name: "Crunchy oat granola", brands: "Jordans", serving_quantity: 40, nutriments: { "energy-kcal_100g": 455, proteins_100g: 9, carbohydrates_100g: 68, fat_100g: 15, fiber_100g: 8 } })!;
    const { lookup, calls } = lookupOf({ [YOGHURT]: yoghurt, [GRANOLA]: granola, "4000000000000": "down" });
    ctx = await testApp({ productLookup: lookup, ai: opts.ai ?? null });
    saveProfile(ctx.db, makeProfile({ language: opts.language ?? "en" }), NOW_ISO);
    return calls;
  }

  it("finds a product in the app's language, and asks Open Food Facts only once", async () => {
    const calls = await setup({ language: "it" });
    const first = await req("GET", `/api/products/${YOGHURT}`);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ barcode: YOGHURT, name: "Yogurt greco Total 0%", brand: "Fage", serving_g: 170, source: "off" });
    await req("GET", `/api/products/${YOGHURT}`);
    expect(calls).toEqual([YOGHURT]);
  });

  it("translates a name missing in the app's language once, with one small call", async () => {
    const ai = fakeAi([], [textReply(JSON.stringify({ name: "Griechischer Joghurt Total 0%" }))]);
    await setup({ language: "de", ai });
    expect((await req("GET", `/api/products/${YOGHURT}`)).json().name).toBe("Griechischer Joghurt Total 0%");
    expect((await req("GET", `/api/products/${YOGHURT}`)).json().name).toBe("Griechischer Joghurt Total 0%");
    expect(ai.structuredRequests).toHaveLength(1);
    expect(ai.structuredRequests[0]).toMatchObject({ fast: true, effort: "low" });
  });

  it("keeps the original name when the coach is off", async () => {
    await setup({ language: "de" });
    expect((await req("GET", `/api/products/${YOGHURT}`)).json().name).toBe("Total 0% Greek yoghurt");
  });

  it("says not found for an unknown barcode, unavailable when the database can't be reached, and refuses a non-barcode", async () => {
    await setup();
    expect((await req("GET", "/api/products/12345678")).statusCode).toBe(404);
    expect((await req("GET", "/api/products/4000000000000")).statusCode).toBe(503);
    expect((await req("GET", "/api/products/abc")).statusCode).toBe(404);
  });

  it("logs two scanned products as one entry, with numbers scaled to the portions, once", async () => {
    await setup();
    await req("GET", `/api/products/${YOGHURT}`);
    await req("GET", `/api/products/${GRANOLA}`);
    const id = randomUUID();
    const body = { id, date: "2026-10-03", items: [{ barcode: YOGHURT, grams: 170, quantity: "1 pot (170 g)" }, { barcode: GRANOLA, grams: 40, quantity: "40 g" }] };
    const first = await req("POST", "/api/products/log", body);
    expect(first.statusCode).toBe(201);
    const entry = first.json().entry;
    expect(entry).toMatchObject({ id, source: "barcode", message_id: null });
    expect(entry.foods).toMatchObject([
      { name: "Total 0% Greek yoghurt (Fage)", quantity: "1 pot (170 g)", grams: 170, kcal: 92, protein_g: 17.5, carbs_g: 6, salt_g: 0.19, micros: [{ nutrient: "calcium_mg", amount: 187 }] },
      { name: "Crunchy oat granola (Jordans)", grams: 40, kcal: 182, protein_g: 3.6, fibre_g: 3.2, micros: null },
    ]);
    expect((await req("POST", "/api/products/log", body)).statusCode).toBe(200);
    const day = (await req("GET", "/api/days/today")).json();
    expect(day.entries.filter((e: { source: string }) => e.source === "barcode")).toHaveLength(1);
  });

  it("won't log a product that wasn't looked up first", async () => {
    await setup();
    const res = await req("POST", "/api/products/log", { id: randomUUID(), date: "2026-10-03", items: [{ barcode: YOGHURT, grams: 100, quantity: "100 g" }] });
    expect(res.statusCode).toBe(404);
  });
});

describe("remembering a label read from a photo (2026-12-08)", () => {
  let ctx: TestApp | undefined;
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
  });
  const CODE = "8004030112417";
  const LABEL = {
    barcode: CODE, name: "Wholegrain crackers", brand: "Mulino", unit: "g", serving_g: 30, pack_g: 250,
    per_100: { kcal: 420, protein_g: 11, carbs_g: 62, fat_g: 12, fibre_g: 9, saturated_fat_g: 1.5, sugars_g: 3, added_sugars_g: null, salt_g: 1.6, alcohol_pct: 0, micros: [] },
  };

  async function setup(steps: Parameters<typeof fakeAi>[0]) {
    const calls: string[] = [];
    const ai = fakeAi(steps);
    ctx = await testApp({ ai, productLookup: async (code) => (calls.push(code), null) });
    saveProfile(ctx.db, makeProfile(), NOW_ISO);
    const saved = savePhoto(ctx.db, ctx.photoDir, fakeJpeg(30, 20), NOW_ISO);
    if (!saved.ok) throw new Error("photo refused");
    return { ai, calls, photo: saved.photo.id };
  }
  const send = (body: object) =>
    ctx!.app.inject({ method: "POST", url: "/api/messages", headers: ctx!.headers, payload: { id: randomUUID(), sent_at: "2026-10-03T11:58:00.000Z", text: "Nutrition label, barcode 8004030112417: ", ...body } });

  it("offers save_product with the barcode, keeps the label, and the next scan needs neither the database nor the coach", async () => {
    const { ai, calls, photo } = await setup([
      toolCall([{ name: "save_product", input: LABEL }, { name: "log_items", input: logItemsInput() }]),
      textReply("Logged, and I'll know these crackers next time."),
    ]);
    expect((await send({ photo_ids: [photo], barcode: CODE })).statusCode).toBe(201);
    const first = ai.requests[0];
    expect(first.tools.map((t) => t.name)).toContain("save_product");
    expect(JSON.stringify(first.messages[0].content)).toContain(`label_barcode: ${CODE}`);
    const scan = await ctx!.app.inject({ method: "GET", url: `/api/products/${CODE}`, headers: ctx!.headers });
    expect(scan.statusCode).toBe(200);
    expect(scan.json()).toMatchObject({ barcode: CODE, name: "Wholegrain crackers", brand: "Mulino", serving_g: 30, pack_g: 250, source: "label", per_100: { kcal: 420, fibre_g: 9 } });
    expect(calls).toEqual([]);
    expect(ai.requests).toHaveLength(2);
  });

  it("refuses a label saved under another barcode", async () => {
    const { ai, photo } = await setup([
      toolCall([{ name: "save_product", input: { ...LABEL, barcode: "12345678" } }]),
      textReply("Sorry."),
    ]);
    await send({ photo_ids: [photo], barcode: CODE });
    expect(JSON.stringify(ai.requests[1].messages)).toContain(`barcode must be ${CODE}`);
    expect((await ctx!.app.inject({ method: "GET", url: `/api/products/${CODE}`, headers: ctx!.headers })).statusCode).toBe(404);
  });

  it("needs a photo to go with a barcode", async () => {
    await setup([]);
    expect((await send({ photo_ids: [], barcode: CODE })).statusCode).toBe(400);
  });
});
