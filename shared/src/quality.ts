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
