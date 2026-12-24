import type { FoodItemData } from "../log/entries.ts";
import type { Language } from "../shared.ts";
import type { Catalogue } from "./catalogue.ts";

// Label values for branded foods the coach logs by name (2026-12-24 Italian products). The coach still decides what
// was eaten and how much; when it names a branded product that the catalogue knows, the macros come from the label,
// scaled to the portion. No model call: the coach only fills in one more field.

/** Said in the item's assumption, so the card shows where the numbers came from. */
const FROM_LABEL: Record<Language, string> = {
  en: "Values from the label of",
  it: "Valori dall'etichetta di",
  fr: "Valeurs de l'étiquette de",
  de: "Werte vom Etikett von",
  es: "Valores de la etiqueta de",
  lt: "Vertės iš etiketės:",
  zh: "数值来自包装标签：",
};
const SEPARATOR = " · ";

/**
 * A label more than twice or less than half the coach's estimate is more likely the wrong product (a sauce for the
 * pasta, a light version) than a bad estimate, so the estimate stays.
 */
const MAX_RATIO = 2;

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The assumption without a label note an earlier call added, which update_entry sends back as it was. */
function withoutLabelNote(assumption: string): string {
  for (const prefix of Object.values(FROM_LABEL)) {
    const at = assumption.indexOf(prefix);
    if (at === 0) return "";
    const inner = assumption.indexOf(SEPARATOR + prefix);
    if (inner >= 0) return assumption.slice(0, inner);
  }
  return assumption;
}

export function labelFood(food: FoodItemData, product: string, catalogue: Catalogue | null | undefined, language: Language): FoodItemData {
  if (!catalogue || !product.trim()) return food;
  const match = catalogue.find(product);
  if (!match) return food;
  // A drink measured in ml has no grams; its label is per 100 ml.
  const amount = food.grams ?? (match.unit === "ml" && food.fluid_ml > 0 ? food.fluid_ml : null);
  if (amount === null || amount <= 0 || food.kcal < 5) return food;
  const factor = amount / 100;
  const n = match.per_100;
  const kcal = n.kcal * factor;
  if (kcal / food.kcal > MAX_RATIO || food.kcal / kcal > MAX_RATIO) return food;

  const sugars = round1(n.sugars_g * factor);
  const label = !match.brand || match.name.toLowerCase().includes(match.brand.toLowerCase()) ? match.name : `${match.brand} ${match.name}`;
  const before = withoutLabelNote(food.assumption);
  const note = `${FROM_LABEL[language]} ${label}`;
  return {
    ...food,
    kcal: Math.round(kcal),
    protein_g: round1(n.protein_g * factor),
    carbs_g: round1(n.carbs_g * factor),
    fat_g: round1(n.fat_g * factor),
    fibre_g: round1(n.fibre_g * factor),
    saturated_fat_g: round1(n.saturated_fat_g * factor),
    sugars_g: sugars,
    salt_g: round2(n.salt_g * factor),
    // The label's own added sugars when it has them; otherwise the coach's estimate, held to the label's total.
    added_sugars_g: n.added_sugars_g !== null && n.added_sugars_g !== undefined ? Math.min(round1(n.added_sugars_g * factor), sugars) : food.added_sugars_g === null ? null : Math.min(food.added_sugars_g, sugars),
    assumption: before ? `${before}${SEPARATOR}${note}` : note,
  };
}
