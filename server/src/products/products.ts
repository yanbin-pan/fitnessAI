import { eq } from "drizzle-orm";
import { z } from "zod";
import { AiError } from "../ai/client.ts";
import type { AiClient } from "../ai/client.ts";
import { strictJsonSchema } from "../coach/tools.ts";
import { callsOn, recordRun } from "../coach/usage.ts";
import { products } from "../db/schema.ts";
import type { Sql } from "../db/types.ts";
import type { Drink, Language, Product, ProductNutrients, ProductQuality } from "../shared.ts";
import type { FoundProduct, ProductLookup } from "./off.ts";

// Products by barcode (2026-12-07 barcode design): the cache, then Open Food Facts, and a name in the app's language.

/** A found product is looked up again after a month, in case its label changed; a miss after a day. */
const FOUND_FOR_MS = 30 * 24 * 3600_000;
const MISSING_FOR_MS = 24 * 3600_000;
const LOOKUP_TIMEOUT_MS = 8000;
const TRANSLATE_TIMEOUT_MS = 10_000;

const LANGUAGE_NAMES: Record<Language, string> = {
  en: "English", it: "Italian", zh: "Simplified Chinese", lt: "Lithuanian", fr: "French", de: "German", es: "Spanish",
};

export interface ProductDeps {
  db: Sql;
  lookup: ProductLookup;
  ai: AiClient | null;
  /** The person's model calls a day: a translation counts like any other. */
  dailyCallCap: number;
  now: Date;
  today: string;
  language: Language;
}

type Row = typeof products.$inferSelect;

function cached(db: Sql, barcode: string): Row | undefined {
  return db.select().from(products).where(eq(products.barcode, barcode)).get();
}

/** Stored when the lookup said nothing about quality, so the row isn't taken for one cached before quality existed. */
const NO_QUALITY: ProductQuality = { nutriscore: null, nova: null, additives: [], organic: false };

function store(db: Sql, barcode: string, found: FoundProduct | null, nowIso: string, source: "off" | "label" = "off"): void {
  const row = found
    ? { barcode, found: true, names: found.names, brand: found.brand, unit: found.unit, serving_g: found.serving_g, pack_g: found.pack_g, beverage: found.beverage, drink: found.drink, per_100: found.per_100, quality: found.quality ?? NO_QUALITY, source, fetched_at: nowIso }
    : { barcode, found: false, names: {}, brand: "", unit: "g", serving_g: null, pack_g: null, beverage: false, drink: null, per_100: {}, quality: NO_QUALITY, source: "off", fetched_at: nowIso };
  db.insert(products).values(row).onConflictDoUpdate({ target: products.barcode, set: row }).run();
}

function view(row: Row, name: string): Product {
  return {
    barcode: row.barcode,
    name,
    brand: row.brand,
    unit: row.unit === "ml" ? "ml" : "g",
    serving_g: row.serving_g,
    pack_g: row.pack_g,
    beverage: row.beverage,
    drink: row.drink as Drink | null,
    per_100: row.per_100 as ProductNutrients,
    source: row.source === "label" ? "label" : "off",
    quality: row.source === "label" ? null : ((row.quality as ProductQuality | null) ?? null),
  };
}

const Translation = z.strictObject({ name: z.string().describe("The product name in the target language") });

/** One cheap call, once per product and language; the original name when the coach can't be asked. */
async function translate(deps: ProductDeps, row: Row): Promise<string | null> {
  const names = row.names;
  const source = names._ ?? Object.values(names)[0];
  if (!deps.ai || !source) return null;
  if (callsOn(deps.db, deps.today) >= deps.dailyCallCap) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
  try {
    const response = await deps.ai.structured(
      {
        system: "You translate names of packaged food and drink products for a nutrition app. Keep brand names and product line names as they are; translate the description of the food. Answer with a short, natural product name only.",
        prompt: `Target language: ${LANGUAGE_NAMES[deps.language]}\nBrand: ${row.brand || "unknown"}\nName: ${source}`,
        schema: strictJsonSchema(Translation),
        effort: "low",
        fast: true,
      },
      controller.signal,
    );
    recordRun(deps.db, { messageId: `product:${row.barcode}`, date: deps.today, model: response.model, calls: 1, usage: response.usage, nowIso: deps.now.toISOString() });
    const raw = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const parsed = Translation.safeParse(JSON.parse(raw));
    const name = parsed.success ? parsed.data.name.trim().slice(0, 150) : "";
    return name || null;
  } catch (err) {
    if (err instanceof AiError || err instanceof SyntaxError) return null;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export type ProductOutcome = { ok: true; product: Product } | { ok: false; error: "not_found" | "unavailable" };

/** The product for a barcode, from the cache when it is fresh, else from Open Food Facts; its name in the app's language. */
export async function findProduct(deps: ProductDeps, barcode: string): Promise<ProductOutcome> {
  const nowMs = deps.now.getTime();
  let row = cached(deps.db, barcode);
  // A label read from the person's own photo is kept as it is: it is what they actually buy.
  const fresh = row && (row.source === "label" || nowMs - Date.parse(row.fetched_at) < (row.found ? FOUND_FOR_MS : MISSING_FOR_MS)) && !(row.found && row.source === "off" && row.quality === null);
  if (!fresh) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
    try {
      const found = await deps.lookup(barcode, controller.signal);
      // Names already translated stay with the product when it is refreshed.
      if (found && row?.found) for (const [l, n] of Object.entries(row.names)) if (!found.names[l]) found.names[l] = n;
      store(deps.db, barcode, found, deps.now.toISOString());
      row = cached(deps.db, barcode);
    } catch {
      // Unreachable: an older copy is better than nothing.
      if (!row?.found) return { ok: false, error: "unavailable" };
    } finally {
      clearTimeout(timer);
    }
  }
  if (!row?.found) return { ok: false, error: "not_found" };
  let name = row.names[deps.language];
  if (!name) {
    const translated = await translate(deps, row);
    if (translated) {
      const names = { ...row.names, [deps.language]: translated };
      deps.db.update(products).set({ names }).where(eq(products.barcode, barcode)).run();
      name = translated;
    } else {
      name = row.names._ ?? Object.values(row.names)[0];
    }
  }
  return { ok: true, product: view(row, name) };
}

/** A cached product, for logging: logging never reaches out, since the phone only offers what it was just shown. */
export function cachedProduct(db: Sql, barcode: string, language: Language): Product | null {
  const row = cached(db, barcode);
  if (!row?.found) return null;
  return view(row, row.names[language] ?? row.names._ ?? Object.values(row.names)[0]);
}

/** Keeps a label the coach read from a photo under its barcode (2026-12-08): the next scan opens it, with no coach. */
export function saveLabel(db: Sql, barcode: string, product: FoundProduct, nowIso: string): void {
  store(db, barcode, product, nowIso, "label");
}
