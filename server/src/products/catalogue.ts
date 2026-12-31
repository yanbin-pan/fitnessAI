import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { Worker } from "node:worker_threads";
import { createGunzip } from "node:zlib";
import type { ProductNutrients } from "../shared.ts";
import type { FoundProduct, ProductLookup } from "./off.ts";
import { parseProduct } from "./off.ts";

// Italian products (2026-12-24): a local copy of the Italian part of Open Food Facts (ODbL), shared by everyone.
// It gives label values to branded foods the coach logs by name, at no extra model call, and answers a barcode scan
// when Open Food Facts can't be reached or doesn't know the code. It is rebuilt from Open Food Facts' monthly-fresh CSV
// export, streamed and filtered, so nothing larger than the copy itself is ever kept.

const EXPORT_URL = "https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz";
const USER_AGENT = "Zabaione/1.0 (https://zabaione.app)";
/** Rebuilt once it is a month old. */
export const CATALOGUE_MAX_AGE_MS = 30 * 24 * 3600_000;
// v2 (2026-12-31) keeps the quality fields; the name change makes every Pi build a fresh copy.
const FILE = "off-italy-v2.sqlite";

/** A product found by name: what the coach's item is checked against. */
export interface CatalogueMatch {
  code: string;
  name: string;
  brand: string;
  unit: "g" | "ml";
  per_100: ProductNutrients;
}

export interface Catalogue {
  /** The best product for a brand and product name as printed on the pack; null when nothing matches well enough. */
  find(product: string): CatalogueMatch | null;
  byBarcode(code: string): FoundProduct | null;
  /** Whether a copy is open. */
  ready(): boolean;
  /** Builds a fresh copy if there is none or it is a month old. Never throws. */
  refreshIfStale(log?: CatalogueLog): Promise<void>;
  close(): void;
}

export interface CatalogueLog {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/** Sold in Italy, or carrying an Italian GS1 prefix (800–839): Italian brands sold abroad often aren't tagged Italy. */
export function isItalian(code: string, countriesTags: string): boolean {
  if (countriesTags.split(",").includes("en:italy")) return true;
  return code.length === 13 && code >= "800" && code < "840";
}

const STOPWORDS = new Set([
  "di", "da", "del", "della", "dello", "dei", "degli", "delle", "al", "alla", "allo", "ai", "agli", "alle", "con", "e", "ed",
  "il", "lo", "la", "le", "gli", "un", "una", "in", "per", "the", "of", "with", "and", "a", "de", "du", "des", "et", "mit", "und",
]);

/** Lowercase words without accents, the way the full-text index sees them. */
export function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

const SCHEMA = `
  CREATE TABLE products (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    brand TEXT NOT NULL,
    data TEXT NOT NULL,
    scans INTEGER NOT NULL
  );
  CREATE VIRTUAL TABLE products_fts USING fts5(
    name, brand, content='products', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2'
  );
`;

/** A CSV row as parseProduct expects an API product. */
function productRecord(row: Record<string, string>): Record<string, unknown> {
  const nutriments: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) if (key.endsWith("_100g") && value !== "") nutriments[key] = value;
  return {
    product_name: row.product_name,
    generic_name: row.generic_name,
    brands: row.brands,
    product_quantity: row.product_quantity,
    product_quantity_unit: "",
    serving_quantity: row.serving_quantity,
    serving_quantity_unit: "",
    categories_tags: (row.categories_tags ?? "").split(",").filter(Boolean),
    nutriments,
    nutriscore_grade: row.nutriscore_grade,
    nova_group: row.nova_group,
    additives_tags: row.additives_tags,
    labels_tags: row.labels_tags,
  };
}

/**
 * Writes a catalogue file from the export's lines (tab-separated, header first). Rows whose field count is off, which
 * the export has a few of, are skipped. Returns how many products were kept.
 */
export async function buildCatalogue(lines: AsyncIterable<string>, file: string): Promise<number> {
  fs.rmSync(file, { force: true });
  const db = new Database(file);
  try {
    db.pragma("journal_mode = OFF");
    db.pragma("synchronous = OFF");
    db.exec(SCHEMA);
    const insert = db.prepare("INSERT OR REPLACE INTO products (code, name, brand, data, scans) VALUES (?, ?, ?, ?, ?)");
    let header: string[] | null = null;
    let at: Record<string, number> = {};
    let batch: unknown[][] = [];
    let kept = 0;
    const flush = db.transaction((rows: unknown[][]) => {
      for (const r of rows) insert.run(...r);
    });
    for await (const line of lines) {
      if (!header) {
        header = line.split("\t");
        at = Object.fromEntries(header.map((h, i) => [h, i]));
        continue;
      }
      const cells = line.split("\t");
      if (cells.length !== header.length) continue;
      const code = cells[at.code];
      if (!code || !/^\d{8,14}$/.test(code)) continue;
      if (!cells[at["energy-kcal_100g"]] && !cells[at["energy-kj_100g"]]) continue;
      if (!isItalian(code, cells[at.countries_tags] ?? "")) continue;
      const row = Object.fromEntries(header.map((h, i) => [h, cells[i]]));
      const found = parseProduct(productRecord(row));
      if (!found) continue;
      const name = found.names._ ?? Object.values(found.names)[0];
      batch.push([code, name, found.brand, JSON.stringify(found), Number(row.unique_scans_n) || 0]);
      kept++;
      if (batch.length >= 2000) {
        flush(batch);
        batch = [];
      }
    }
    flush(batch);
    db.exec("INSERT INTO products_fts (rowid, name, brand) SELECT rowid, name, brand FROM products");
    db.exec("INSERT INTO products_fts (products_fts) VALUES ('optimize')");
    db.exec("VACUUM");
    return kept;
  } finally {
    db.close();
  }
}

/** The export's lines, gunzipped as they arrive. */
export async function* exportLines(url: string, signal?: AbortSignal): AsyncGenerator<string> {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal });
  if (!response.ok || !response.body) throw new Error(`Open Food Facts export answered ${response.status}`);
  const text = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream).pipe(createGunzip());
  text.setEncoding("utf8");
  let rest = "";
  for await (const chunk of text as AsyncIterable<string>) {
    const parts = (rest + chunk).split("\n");
    rest = parts.pop() ?? "";
    for (const part of parts) yield part.endsWith("\r") ? part.slice(0, -1) : part;
  }
  if (rest) yield rest;
}

function buildInWorker(url: string, file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./catalogue-worker.ts", import.meta.url), {
      workerData: { url, file },
      // A small heap makes the worker collect its garbage strings as it goes, instead of growing toward the pod's limit.
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    });
    worker.once("message", (result: { ok: boolean; kept?: number; error?: string }) => {
      void worker.terminate();
      if (result.ok) resolve(result.kept ?? 0);
      else reject(new Error(result.error));
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0) reject(new Error(`catalogue worker exited with ${code}`));
    });
  });
}

/** A match only has to share enough words here; its calories are checked against the coach's estimate later. */
const MIN_WORDS = 2;
const MAX_WORDS = 6;
/** Of the words given, the share a product must have. */
const MIN_SHARE = 0.75;

export interface CatalogueOptions {
  /** Where the export comes from; tests point it elsewhere. */
  source?: () => AsyncIterable<string>;
  now?: () => Date;
}

/** The catalogue kept in <dataDir>/catalogue. Opens what is there; refreshIfStale builds or renews it. */
export function createCatalogue(dataDir: string, options: CatalogueOptions = {}): Catalogue {
  const dir = path.join(dataDir, "catalogue");
  const file = path.join(dir, FILE);
  const now = options.now ?? (() => new Date());
  let db: Database.Database | null = null;
  let building: Promise<void> | null = null;
  // The copy before quality fields: dropped so the Pi doesn't keep two.
  fs.rmSync(path.join(dir, "off-italy.sqlite"), { force: true });

  const open = () => {
    db?.close();
    db = null;
    if (fs.existsSync(file)) db = new Database(file, { readonly: true, fileMustExist: true });
  };
  try {
    open();
  } catch {
    db = null;
  }

  const rowToFound = (data: string): FoundProduct => JSON.parse(data) as FoundProduct;

  return {
    ready: () => db !== null,
    byBarcode(code) {
      if (!db) return null;
      const row = db.prepare("SELECT data FROM products WHERE code = ?").get(code) as { data: string } | undefined;
      return row ? rowToFound(row.data) : null;
    },
    find(product) {
      if (!db) return null;
      const terms = [...new Set(words(product))].slice(0, MAX_WORDS);
      if (terms.length < MIN_WORDS) return null;
      // Any of the words, best first; then the candidate sharing most of them wins, so a missing size or flavour
      // doesn't hide the product while a missing key word ("pomodoro") doesn't pick another one.
      const rows = db
        .prepare(
          `SELECT p.code, p.name, p.brand, p.data FROM products_fts f JOIN products p ON p.rowid = f.rowid
           WHERE products_fts MATCH ? ORDER BY bm25(products_fts, 1.0, 2.0), p.scans DESC LIMIT 40`,
        )
        .all(terms.map((t) => `"${t}"*`).join(" OR ")) as { code: string; name: string; brand: string; data: string }[];
      const needed = Math.max(MIN_WORDS, Math.ceil(terms.length * MIN_SHARE));
      let best: (typeof rows)[number] | null = null;
      let bestShared = 0;
      for (const row of rows) {
        const have = words(`${row.brand} ${row.name}`);
        const shared = terms.filter((t) => have.some((w) => w.startsWith(t))).length;
        if (shared > bestShared) {
          best = row;
          bestShared = shared;
        }
      }
      if (best && bestShared >= needed) {
        const found = rowToFound(best.data);
        return { code: best.code, name: best.name, brand: best.brand, unit: found.unit, per_100: found.per_100 };
      }
      return null;
    },
    refreshIfStale(log) {
      if (building) return building;
      const age = fs.existsSync(file) ? now().getTime() - fs.statSync(file).mtimeMs : Infinity;
      if (age < CATALOGUE_MAX_AGE_MS) return Promise.resolve();
      building = (async () => {
        const temp = `${file}.building`;
        const started = Date.now();
        try {
          fs.mkdirSync(dir, { recursive: true });
          const kept = options.source ? await buildCatalogue(options.source(), temp) : await buildInWorker(EXPORT_URL, temp);
          fs.renameSync(temp, file);
          open();
          log?.info({ products: kept, seconds: Math.round((Date.now() - started) / 1000) }, "Italian product catalogue rebuilt");
        } catch (err) {
          fs.rmSync(temp, { force: true });
          log?.error({ err }, "Italian product catalogue could not be rebuilt");
        } finally {
          building = null;
        }
      })();
      return building;
    },
    close() {
      db?.close();
      db = null;
    },
  };
}

/** Open Food Facts first, then the local copy when it is unreachable or doesn't know the code. */
export function withCatalogue(lookup: ProductLookup, catalogue: Catalogue | null | undefined): ProductLookup {
  if (!catalogue) return lookup;
  return async (barcode, signal) => {
    try {
      return (await lookup(barcode, signal)) ?? catalogue.byBarcode(barcode);
    } catch (err) {
      const local = catalogue.byBarcode(barcode);
      if (local) return local;
      throw err;
    }
  };
}
