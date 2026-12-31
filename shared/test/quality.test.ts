import { describe, expect, it } from "vitest";
import { additiveRisk, estimateGrade, itemQuality, parseQuality, qualityScore, weekQuality } from "../src/quality.ts";
import type { QualityItem } from "../src/quality.ts";

describe("qualityScore", () => {
  it("has no number without a Nutri-Score", () => {
    expect(qualityScore(null)).toBeNull();
    expect(qualityScore({ nutriscore: null, nova: 4, additives: ["e250"], organic: false })).toBeNull();
  });

  it("starts from the grade and moves with processing, additives and organic", () => {
    expect(qualityScore({ nutriscore: "a", nova: 1, additives: [], organic: true })).toMatchObject({ score: 100, band: "great" });
    expect(qualityScore({ nutriscore: "b", nova: null, additives: [], organic: false })).toMatchObject({ score: 74, band: "good" });
    // Two butters, same grade: one plain, one with an emulsifier and a colouring.
    const plain = qualityScore({ nutriscore: "e", nova: 2, additives: [], organic: false })!;
    const spread = qualityScore({ nutriscore: "e", nova: 4, additives: ["e471", "e160a"], organic: false })!;
    expect(plain.score).toBe(14);
    expect(spread.score).toBe(0);
  });

  it("keeps a higher-risk additive below 50, and lists it first", () => {
    const ham = qualityScore({ nutriscore: "a", nova: 3, additives: ["e301", "e250", "e451"], organic: false })!;
    expect(ham.score).toBe(45);
    expect(ham.band).toBe("fair");
    expect(ham.flagged.map((f) => f.code)).toEqual(["e250", "e451", "e301"]);
  });

  it("counts an additive and its variant once", () => {
    expect(qualityScore({ nutriscore: "e", nova: 4, additives: ["e322", "e322i"], organic: false })!.flagged).toEqual([{ code: "e322", risk: "low" }]);
  });

  it("caps what additives can take away", () => {
    const many = qualityScore({ nutriscore: "a", nova: null, additives: ["e950", "e955", "e466", "e407", "e330", "e322", "e471", "e412", "e415", "e500"], organic: false })!;
    expect(many.score).toBe(92 - 24 - 8);
  });
});

describe("additiveRisk", () => {
  it("reads variants by their base code", () => {
    expect(additiveRisk("E250")).toBe("high");
    expect(additiveRisk("e450i")).toBe("moderate");
    expect(additiveRisk("e407a")).toBe("moderate");
    expect(additiveRisk("e322i")).toBe("low");
  });
});

describe("parseQuality", () => {
  it("reads the CSV export's comma lists like the API's arrays", () => {
    expect(parseQuality({ nutriscore_grade: "C", nova_group: "3", additives_tags: "en:e330,en:e202", labels_tags: "en:organic,en:vegan" }))
      .toEqual({ nutriscore: "c", nova: 3, additives: ["e330", "e202"], organic: true });
  });

  it("is null when there is nothing to say", () => {
    expect(parseQuality({ nutriscore_grade: "unknown", nova_group: "", additives_tags: "", labels_tags: "" })).toBeNull();
  });
});

const food = (over: Partial<QualityItem>): QualityItem => ({
  name: "x", grams: 100, fluid_ml: 0, kcal: 100, protein_g: 0, fibre_g: 0, saturated_fat_g: 0, sugars_g: 0, salt_g: 0, alcohol_units: 0, groups: [], ...over,
});
const BROCCOLI = food({ name: "Broccoli", grams: 150, kcal: 51, protein_g: 4, fibre_g: 4, sugars_g: 2, groups: [{ group: "vegetables", portions: 2 }] });
const SPREAD = food({ name: "Nutella toast", grams: 60, kcal: 320, protein_g: 4, fibre_g: 1.5, saturated_fat_g: 5.5, sugars_g: 28, salt_g: 0.3, groups: [{ group: "ultra_processed", portions: 1 }] });
const BACON = food({ name: "Bacon", grams: 50, kcal: 230, protein_g: 12, saturated_fat_g: 7, salt_g: 1.6, groups: [{ group: "processed_meat", portions: 1 }] });

describe("estimateGrade", () => {
  it("grades by nutrients per 100 g, like Nutri-Score", () => {
    expect(estimateGrade(BROCCOLI)).toBe("a");
    expect(estimateGrade(SPREAD)).toBe("e");
    expect(estimateGrade(food({ grams: null }))).toBeNull();
  });

  it("grades drinks by sugar, with water at the top", () => {
    expect(estimateGrade(food({ grams: null, fluid_ml: 330, kcal: 139, sugars_g: 35 }))).toBe("e");
    expect(estimateGrade(food({ grams: null, fluid_ml: 250, kcal: 0 }))).toBe("a");
  });
});

describe("itemQuality", () => {
  it("leaves alcohol out and treats processed meat like a nitrite product", () => {
    expect(itemQuality(food({ alcohol_units: 2 }))).toBeNull();
    expect(itemQuality(BACON)!.score).toBeLessThan(25);
    expect(itemQuality(BROCCOLI)!.band).toBe("great");
  });
});

describe("weekQuality", () => {
  it("splits calories by band, lists the culprits and compares with the week before", () => {
    const week = weekQuality([BROCCOLI, SPREAD, SPREAD, BACON, food({ name: "Beer", alcohol_units: 2, kcal: 200 })], [SPREAD])!;
    expect(week.bands.poor).toBeGreaterThan(80);
    expect(week.bands.great + week.bands.good + week.bands.fair + week.bands.poor).toBeGreaterThanOrEqual(99);
    expect(week.culprits.map((c) => [c.name, c.times])).toEqual([["Nutella toast", 2], ["Bacon", 1]]);
    expect(week.good_pct_before).toBe(0);
    expect(week.scored_pct).toBe(100);
  });

  it("is null with nothing to score", () => {
    expect(weekQuality([food({ grams: null })])).toBeNull();
  });
});
