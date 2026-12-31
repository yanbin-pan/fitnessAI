// Food quality score (2026-12-31): Zabaione's own 0–100 score for a scanned product, from what Open Food Facts knows
// about it: its Nutri-Score grade (most of the score), how processed it is (NOVA group), its additives and an organic
// label. Computed in code from stored facts, so it costs nothing and the phone and the server always agree.

/** What Open Food Facts says about a product's quality. Every part may be missing. */
export interface ProductQuality {
  /** Nutri-Score grade; null when not computed for this product. */
  nutriscore: "a" | "b" | "c" | "d" | "e" | null;
  /** NOVA processing group: 1 unprocessed … 4 ultra-processed. */
  nova: 1 | 2 | 3 | 4 | null;
  /** E-numbers, lowercase, such as "e250". */
  additives: string[];
  organic: boolean;
}

export type AdditiveRisk = "high" | "moderate" | "low";

// Our own tiers, from EFSA re-evaluations, the IARC classifications and the EU "may affect activity and attention in
// children" warning. High caps the whole score below "good"; moderate takes a clear bite; anything else a small one.
const HIGH = new Set([
  "e249", "e250", "e251", "e252", // nitrites and nitrates in cured meat
  "e171", // titanium dioxide, banned in EU food since 2022
  "e102", "e104", "e110", "e122", "e124", "e129", // colours with the children's-attention warning
  "e320", "e321", // BHA, BHT
  "e951", // aspartame (IARC 2B)
]);
const MODERATE = new Set([
  "e150c", "e150d", // ammonia caramels
  "e338", "e339", "e340", "e341", "e450", "e451", "e452", // added phosphates
  "e407", "e407a", "e433", "e466", // carrageenan, polysorbate 80, carboxymethylcellulose
  "e950", "e952", "e954", "e955", // acesulfame K, cyclamate, saccharin, sucralose
  "e220", "e221", "e222", "e223", "e224", "e228", // sulphites
  "e621", // monosodium glutamate
]);

/** The base of an additive code: "e150d" stays, "e322i" becomes "e322". */
const base = (code: string) => code.replace(/^(e\d+[a-d]?)[ivx]*$/, "$1");

export function additiveRisk(code: string): AdditiveRisk {
  const c = base(code.toLowerCase());
  if (HIGH.has(c) || HIGH.has(c.replace(/[a-d]$/, ""))) return "high";
  if (MODERATE.has(c) || MODERATE.has(c.replace(/[a-d]$/, ""))) return "moderate";
  return "low";
}

const GRADE_POINTS = { a: 92, b: 74, c: 54, d: 34, e: 14 } as const;
const NOVA_POINTS = { 1: 4, 2: 0, 3: -4, 4: -12 } as const;

export type QualityBand = "great" | "good" | "fair" | "poor";

export interface QualityScore {
  score: number;
  band: QualityBand;
  /** The additives that cost points, worst first. */
  flagged: { code: string; risk: AdditiveRisk }[];
}

/** The score, or null when there is no Nutri-Score to stand on: a number from processing alone would mislead. */
export function qualityScore(q: ProductQuality | null | undefined): QualityScore | null {
  if (!q?.nutriscore) return null;
  let score: number = GRADE_POINTS[q.nutriscore];
  if (q.nova) score += NOVA_POINTS[q.nova];
  // E322 and E322i are one additive: count it once.
  const flagged = [...new Set(q.additives.map((a) => base(a.toLowerCase())))]
    .map((code) => ({ code, risk: additiveRisk(code) }))
    .sort((a, b) => order(a.risk) - order(b.risk));
  const moderate = flagged.filter((f) => f.risk === "moderate").length;
  const low = flagged.filter((f) => f.risk === "low").length;
  score -= Math.min(moderate * 8, 24) + Math.min(low * 2, 8);
  if (q.organic) score += 4;
  if (flagged.some((f) => f.risk === "high")) score = Math.min(score, 45);
  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, band: score >= 75 ? "great" : score >= 50 ? "good" : score >= 25 ? "fair" : "poor", flagged };
}

const order = (r: AdditiveRisk) => (r === "high" ? 0 : r === "moderate" ? 1 : 2);

const GRADES = new Set(["a", "b", "c", "d", "e"]);

/** Reads Open Food Facts' fields (API or CSV export); null when it says nothing about quality at all. */
export function parseQuality(p: { nutriscore_grade?: unknown; nova_group?: unknown; additives_tags?: unknown; labels_tags?: unknown }): ProductQuality | null {
  const list = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? v.split(",").filter(Boolean) : [];
  const grade = typeof p.nutriscore_grade === "string" ? p.nutriscore_grade.trim().toLowerCase() : "";
  const novaNum = Number(p.nova_group);
  const additives = list(p.additives_tags)
    .map((t) => t.replace(/^[a-z]{2}:/, "").toLowerCase())
    .filter((t) => /^e\d{3,4}[a-z]*$/.test(t));
  const organic = list(p.labels_tags).some((t) => /^[a-z]{2}:(organic|eu-organic|bio|ab-agriculture-biologique)$/.test(t));
  const quality: ProductQuality = {
    nutriscore: GRADES.has(grade) ? (grade as ProductQuality["nutriscore"]) : null,
    nova: novaNum >= 1 && novaNum <= 4 && Number.isInteger(novaNum) ? (novaNum as ProductQuality["nova"]) : null,
    additives,
    organic,
  };
  return quality.nutriscore || quality.nova || additives.length > 0 || organic ? quality : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Every logged food (2026-12-31, weekly report): most foods have no barcode, so their grade is worked out here from
// what the log already holds, the way Nutri-Score (2023 rules) does it per 100 g, and the coach's food groups stand in
// for the processing level and additives. Same bands as the scan ring, so "Poor" means the same thing everywhere.

/** What itemQuality needs of a logged food. */
export interface QualityItem {
  name: string;
  grams: number | null;
  fluid_ml: number;
  kcal: number;
  protein_g: number;
  fibre_g: number;
  saturated_fat_g: number;
  sugars_g: number;
  salt_g: number;
  alcohol_units: number;
  groups: { group: string; portions: number }[];
}

const steps = (value: number, thresholds: number[]) => thresholds.filter((t) => value > t).length;
const SUGAR_STEPS = [3.4, 6.8, 10, 14, 17, 20, 24, 27, 31, 34, 37, 41, 44, 48, 51];
const SAT_STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const SALT_STEPS = Array.from({ length: 20 }, (_, i) => Math.round((i + 1) * 0.2 * 10) / 10);
const PROTEIN_STEPS = [2.4, 4.8, 7.2, 9.6, 12, 14, 17];
const FIBRE_STEPS = [3, 4.1, 5.2, 6.3, 7.4];
/** One portion of fruit, vegetables or legumes, as the coach counts them. */
const PORTION_G = 80;

/** A Nutri-Score style grade from a food's nutrients; null when its weight is unknown. */
export function estimateGrade(item: QualityItem): ProductQuality["nutriscore"] {
  const portions = (g: string) => item.groups.find((x) => x.group === g)?.portions ?? 0;
  const drink = item.grams === null && item.fluid_ml > 0;
  const amount = drink ? item.fluid_ml : item.grams;
  if (!amount || amount <= 0) return null;
  const per = (v: number) => (v * 100) / amount;
  if (drink) {
    // Drinks: water, tea and coffee are the best; then by sugar, as the beverage rules weigh it most.
    const sugars = per(item.sugars_g);
    if (per(item.kcal) < 2) return "a";
    return sugars >= 8 ? "e" : sugars >= 4.5 ? "d" : sugars >= 1.5 ? "c" : "b";
  }
  const kj = per(item.kcal) * 4.184;
  const negative = Math.min(10, Math.floor(kj / 335)) + steps(per(item.sugars_g), SUGAR_STEPS) + steps(per(item.saturated_fat_g), SAT_STEPS) + steps(per(item.salt_g), SALT_STEPS);
  const fv = Math.min(100, ((portions("vegetables") + portions("fruit") + portions("legumes")) * PORTION_G * 100) / amount);
  const fvPoints = fv > 80 ? 5 : fv > 60 ? 2 : fv > 40 ? 1 : 0;
  const protein = negative >= 11 && fvPoints < 5 ? 0 : steps(per(item.protein_g), PROTEIN_STEPS);
  const total = negative - protein - steps(per(item.fibre_g), FIBRE_STEPS) - fvPoints;
  return total <= 0 ? "a" : total <= 2 ? "b" : total <= 10 ? "c" : total <= 18 ? "d" : "e";
}

/** A logged food's score; null for alcohol (counted on its own) and foods without a weight. */
export function itemQuality(item: QualityItem): QualityScore | null {
  if (item.alcohol_units > 0) return null;
  const has = (g: string) => item.groups.some((x) => x.group === g);
  // Processed meat stands in for the nitrites it usually carries; ultra-processed and fried for the processing level.
  return qualityScore({
    nutriscore: estimateGrade(item),
    nova: has("ultra_processed") ? 4 : has("fried_food") || has("processed_meat") ? 3 : null,
    additives: has("processed_meat") ? ["e250"] : [],
    organic: false,
  });
}

/** A week's food quality: the share of scored calories in each band and the foods pulling it down. */
export interface QualityWeek {
  /** Whole percentages of the scored calories. */
  bands: Record<QualityBand, number>;
  /** Great and good together. */
  good_pct: number;
  /** The share of the week's food calories that could be scored, in %. */
  scored_pct: number;
  /** Poor foods by calories, then fair ones if there are fewer than three poor; at most three. */
  culprits: { name: string; times: number; kcal: number; band: QualityBand }[];
  /** The same good_pct for the 7 days before; null when nothing was scored then. */
  good_pct_before: number | null;
}

/** Null when nothing in the week could be scored. */
export function weekQuality(foods: QualityItem[], before: QualityItem[] | null = null): QualityWeek | null {
  const kcal: Record<QualityBand, number> = { great: 0, good: 0, fair: 0, poor: 0 };
  let all = 0;
  const byName = new Map<string, { name: string; times: number; kcal: number; band: QualityBand; score: number }>();
  for (const food of foods) {
    if (food.alcohol_units > 0) continue;
    all += food.kcal;
    const q = itemQuality(food);
    if (!q) continue;
    kcal[q.band] += food.kcal;
    if (q.band === "poor" || q.band === "fair") {
      const key = food.name.trim().toLocaleLowerCase();
      const seen = byName.get(key) ?? { name: food.name.trim(), times: 0, kcal: 0, band: q.band, score: q.score };
      seen.times += 1;
      seen.kcal += food.kcal;
      if (q.score < seen.score) Object.assign(seen, { band: q.band, score: q.score });
      byName.set(key, seen);
    }
  }
  const scored = kcal.great + kcal.good + kcal.fair + kcal.poor;
  if (scored <= 0) return null;
  const pct = (v: number) => Math.round((v * 100) / scored);
  const bands = { great: pct(kcal.great), good: pct(kcal.good), fair: pct(kcal.fair), poor: pct(kcal.poor) };
  const rank = (band: QualityBand) => [...byName.values()].filter((f) => f.band === band).sort((a, b) => b.kcal - a.kcal);
  const culprits = [...rank("poor"), ...rank("fair")].slice(0, 3).map(({ name, times, kcal: k, band }) => ({ name, times, kcal: Math.round(k), band }));
  const previous = before ? weekQuality(before) : null;
  return {
    bands,
    good_pct: Math.round(((kcal.great + kcal.good) * 100) / scored),
    scored_pct: all > 0 ? Math.round((scored * 100) / all) : 0,
    culprits,
    good_pct_before: previous ? previous.good_pct : null,
  };
}
