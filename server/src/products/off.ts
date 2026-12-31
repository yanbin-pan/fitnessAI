import type { Drink, Micro } from "../shared.ts";
import { LANGUAGES } from "../shared.ts";
import type { ProductNutrients, ProductQuality } from "../shared.ts";
import { parseQuality } from "../shared.ts";

// Open Food Facts (https://world.openfoodfacts.org), ODbL. One product read per scan, and only on a cache miss: their
// API asks for a User-Agent naming the app and allows about 15 product reads a minute per IP.

/** A product as Open Food Facts gives it, reduced to what Zabaione keeps. */
export interface FoundProduct {
  names: Record<string, string>;
  brand: string;
  unit: "g" | "ml";
  serving_g: number | null;
  pack_g: number | null;
  beverage: boolean;
  drink: Drink | null;
  per_100: ProductNutrients;
  /** Absent for a label read from a photo. */
  quality?: ProductQuality | null;
}

/** Looks a barcode up; null when the database has no usable product for it. Throws when it can't be reached. */
export type ProductLookup = (barcode: string, signal: AbortSignal) => Promise<FoundProduct | null>;

const USER_AGENT = "Zabaione/1.0 (https://zabaione.app)";
const FIELDS = [
  "product_name", "generic_name", "lang", "brands", "quantity", "product_quantity", "product_quantity_unit",
  "serving_quantity", "serving_quantity_unit", "nutriments", "categories_tags",
  "nutriscore_grade", "nova_group", "additives_tags", "labels_tags",
  ...LANGUAGES.map((l) => `product_name_${l}`),
];

export const openFoodFacts: ProductLookup = async (barcode, signal) => {
  const url = `https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=${FIELDS.join(",")}`;
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Open Food Facts answered ${response.status}`);
  const body = (await response.json()) as { status?: number; product?: Record<string, unknown> };
  if (body.status !== 1 || !body.product) return null;
  return parseProduct(body.product);
};

const num = (value: unknown): number | null => {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
};
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

// Open Food Facts keeps every *_100g amount in grams; Zabaione's micros are in the unit their name ends in.
const MICRO_KEYS: [Micro, string[], number][] = [
  ["vitamin_a_ug", ["vitamin-a"], 1e6],
  ["vitamin_c_mg", ["vitamin-c"], 1e3],
  ["vitamin_d_ug", ["vitamin-d"], 1e6],
  ["vitamin_e_mg", ["vitamin-e"], 1e3],
  ["vitamin_b12_ug", ["vitamin-b12"], 1e6],
  ["folate_ug", ["vitamin-b9", "folates"], 1e6],
  ["calcium_mg", ["calcium"], 1e3],
  ["iron_mg", ["iron"], 1e3],
  ["magnesium_mg", ["magnesium"], 1e3],
  ["potassium_mg", ["potassium"], 1e3],
  ["zinc_mg", ["zinc"], 1e3],
];

/** Reads a product record; null when it has no calories, since nothing useful can be logged from it. */
export function parseProduct(p: Record<string, unknown>): FoundProduct | null {
  const n = (p.nutriments ?? {}) as Record<string, unknown>;
  const get = (key: string) => num(n[`${key}_100g`]);
  const kj = get("energy-kj") ?? get("energy");
  const kcal = get("energy-kcal") ?? (kj !== null ? kj / 4.184 : null);
  if (kcal === null || kcal > 950) return null;

  const names: Record<string, string> = {};
  for (const l of LANGUAGES) {
    const name = text(p[`product_name_${l}`]);
    if (name) names[l] = name;
  }
  const fallback = text(p.product_name) || text(p.generic_name);
  const lang = text(p.lang);
  if (fallback && lang && !names[lang]) names[lang] = fallback;
  if (fallback) names._ = fallback;
  if (Object.keys(names).length === 0) return null;

  const categories = Array.isArray(p.categories_tags) ? p.categories_tags.filter((c): c is string => typeof c === "string") : [];
  const has = (tag: string) => categories.includes(tag);
  const quantityUnit = text(p.product_quantity_unit).toLowerCase();
  const servingUnit = text(p.serving_quantity_unit).toLowerCase();
  const beverage = has("en:beverages") || quantityUnit === "ml" || servingUnit === "ml";
  const alcohol = get("alcohol") ?? 0;
  const drink: Drink | null =
    alcohol <= 0.5 ? null
    : has("en:beers") || has("en:ciders") ? "beer"
    : has("en:wines") || has("en:sparkling-wines") ? "wine"
    : "cocktail";

  const salt = get("salt") ?? (get("sodium") !== null ? get("sodium")! * 2.5 : 0);
  const micros = MICRO_KEYS.flatMap(([nutrient, keys, factor]) => {
    const grams = keys.map(get).find((v) => v !== null);
    return grams !== undefined && grams !== null && grams > 0 ? [{ nutrient, amount: Math.round(grams * factor * 100) / 100 }] : [];
  });
  const serving = num(p.serving_quantity);
  const pack = num(p.product_quantity);
  return {
    names,
    brand: text(p.brands).split(",")[0]?.trim() ?? "",
    unit: beverage ? "ml" : "g",
    serving_g: serving && serving > 0 && serving <= 5000 ? serving : null,
    pack_g: pack && pack > 0 && pack <= 5000 ? pack : null,
    beverage,
    drink,
    per_100: {
      kcal: Math.round(kcal),
      protein_g: get("proteins") ?? 0,
      carbs_g: get("carbohydrates") ?? 0,
      fat_g: get("fat") ?? 0,
      fibre_g: get("fiber") ?? 0,
      saturated_fat_g: get("saturated-fat") ?? 0,
      sugars_g: get("sugars") ?? 0,
      added_sugars_g: get("added-sugars"),
      salt_g: Math.round(salt * 100) / 100,
      alcohol_pct: alcohol > 0.5 ? alcohol : 0,
      micros,
    },
    quality: parseQuality(p),
  };
}
