import type { FoodItemInput, MicroAmount } from "./schemas.ts";
import type { ProductQuality } from "./quality.ts";
import type { Drink } from "./vocab.ts";

// Packaged products found by barcode (2026-12-07 barcode design). Their nutrients come from Open Food Facts per 100 g
// (or 100 ml) and are scaled to the portion in code, so logging a scan never calls the coach.

/** EAN-8, UPC-A (12), EAN-13 and GTIN-14: digits only. */
export const BARCODE = /^\d{8,14}$/;

/** Nutrients in 100 g, or 100 ml for a drink. */
export interface ProductNutrients {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  saturated_fat_g: number;
  sugars_g: number;
  /** Null when the label doesn't say. */
  added_sugars_g: number | null;
  salt_g: number;
  /** Alcohol by volume, in %; 0 when none. */
  alcohol_pct: number;
  micros: MicroAmount[];
}

export interface Product {
  barcode: string;
  /** In the app's language where one is known. */
  name: string;
  brand: string;
  /** g for food, ml for a drink. */
  unit: "g" | "ml";
  /** One serving, as the label gives it; null when it doesn't. */
  serving_g: number | null;
  /** The whole pack; null when unknown. */
  pack_g: number | null;
  /** True for any drink: non-alcoholic ones count towards fluids. */
  beverage: boolean;
  drink: Drink | null;
  per_100: ProductNutrients;
  /** Where the numbers came from: Open Food Facts, or a label Zabaione read from a photo (2026-12-08). */
  source: "off" | "label";
  /** Nutri-Score, processing and additives from Open Food Facts (2026-12-31); null when unknown or read from a label. */
  quality: ProductQuality | null;
}



const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A product's portion as a logged food item: what the sheet previews and what the server stores, the same numbers. */
export function productItem(product: Product, grams: number, quantity: string): FoodItemInput {
  const f = grams / 100;
  const n = product.per_100;
  const alcoholUnits = n.alcohol_pct > 0 && product.unit === "ml" ? round1((grams * n.alcohol_pct) / 1000) : 0;
  const name = product.brand && !product.name.toLocaleLowerCase().includes(product.brand.toLocaleLowerCase()) ? `${product.name} (${product.brand})` : product.name;
  return {
    name: name.slice(0, 200),
    quantity,
    grams: product.unit === "g" ? Math.round(grams) : null,
    kcal: Math.round(n.kcal * f),
    protein_g: round1(n.protein_g * f),
    carbs_g: round1(n.carbs_g * f),
    fat_g: round1(n.fat_g * f),
    fibre_g: round1(n.fibre_g * f),
    saturated_fat_g: round1(n.saturated_fat_g * f),
    sugars_g: round1(n.sugars_g * f),
    added_sugars_g: n.added_sugars_g === null ? null : round1(n.added_sugars_g * f),
    salt_g: round2(n.salt_g * f),
    fluid_ml: product.beverage && alcoholUnits === 0 ? Math.round(grams) : 0,
    alcohol_units: alcoholUnits,
    drink: alcoholUnits > 0 ? product.drink : null,
    assumption: "",
    groups: [],
    micros: n.micros.length > 0 ? n.micros.map((m) => ({ nutrient: m.nutrient, amount: round2(m.amount * f) })) : null,
  };
}
