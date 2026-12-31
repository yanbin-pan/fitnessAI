import { describe, expect, it } from "vitest";
import { additiveRisk, parseQuality, qualityScore } from "../src/quality.ts";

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
