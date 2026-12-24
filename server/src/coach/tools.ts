import { z } from "zod";
import type { AiTool } from "../ai/client.ts";
import { ACTIVITIES, READING_CONTEXTS, DRINKS, EXERCISE_CATEGORIES, FOOD_GROUPS, MAX_MEMORY_LENGTH, MEMORY_KINDS, MICROS, MUSCLES, MUSCLE_ROLES } from "../shared.ts";

// The coach's tool inputs (spec §6.1). Strict tool use needs every property
// required and every object closed, so optional values are nullable instead of
// optional, and range checks live in amountIssues() rather than in the schema.

const FoodToolItem = z.strictObject({
  name: z.string().describe("The food or drink in the app's language (reply_language), e.g. 'Porridge with semi-skimmed milk'"),
  quantity: z.string().describe("The portion as eaten, in the app's language (reply_language), e.g. '1 bowl (250 g)'"),
  grams: z.number().nullable().describe("Weight in grams, known or estimated; null for a drink measured in ml"),
  product: z
    .string()
    .describe("For a branded packaged product: brand and product as printed on the pack, in its original language, e.g. 'Mulino Bianco Pan di Stelle' or 'Rana Tortellini prosciutto crudo'; empty for unbranded or home-made food, and when the person gave the nutrition values themselves"),
  kcal: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
  fibre_g: z.number(),
  saturated_fat_g: z.number(),
  sugars_g: z.number().describe("Total sugars, as on UK labels"),
  added_sugars_g: z.number().describe("Free sugars, part of sugars_g: sugar added to food plus honey, syrups and fruit juice; 0 for whole fruit, vegetables and plain milk"),
  salt_g: z.number(),
  fluid_ml: z.number().describe("Volume of a non-alcoholic drink; 0 for food"),
  alcohol_units: z.number().describe("UK alcohol units; 0 if none"),
  drink: z
    .enum(DRINKS)
    .nullable()
    .describe("For an alcoholic drink: beer (also cider), wine (also prosecco and champagne) or cocktail (also spirits and shots); null for food and for drinks without alcohol"),
  groups: z
    .array(z.strictObject({ group: z.enum(FOOD_GROUPS), portions: z.number().describe("Portions of the group; fractions are fine") }))
    .describe("Food-group portions; empty when no group applies"),
  assumption: z.string().describe("What you assumed about the portion or recipe, in the app's language (reply_language); empty if nothing was assumed"),
  // A list, like groups, rather than eleven fields: log_items is the strict tool, and its grammar has a size limit.
  micros: z
    .array(z.strictObject({ nutrient: z.enum(MICROS), amount: z.number().describe("In the unit the nutrient's name ends in") }))
    .describe("Estimated vitamins and minerals in the portion as eaten, each listed once; leave out any that are negligible"),
});
export type FoodToolItem = z.infer<typeof FoodToolItem>;

const ExerciseToolItem = z.strictObject({
  name: z.string().describe("The activity in the app's language (reply_language), e.g. 'Barbell bench press' or 'Outdoor run'"),
  category: z.enum(EXERCISE_CATEGORIES),
  activity: z
    .enum(ACTIVITIES)
    .describe(
      "The sport. gym: any weight or machine training, and classes such as HIIT or circuits; photography: a photo walk or shoot; yoga: also pilates and stretching; kayaking: also canoeing and stand-up paddleboarding; boxing: also kickboxing and boxing fitness; martial_arts: karate, judo, jiu-jitsu, taekwondo, MMA; other: anything without a fitting activity, such as squash, table tennis, dance or horse riding",
    ),
  duration_min: z.number().describe("Minutes, including rest between sets; estimate it when not stated"),
  met: z.number().describe("MET value of the activity at the intensity described"),
  sets: z.number().nullable(),
  reps: z.number().nullable(),
  weight_kg: z.number().nullable(),
  distance_km: z.number().nullable(),
  muscles: z
    .array(z.strictObject({ muscle: z.enum(MUSCLES), role: z.enum(MUSCLE_ROLES) }))
    .describe("Muscles worked; empty when the activity has no clear muscle focus"),
  assumption: z.string().describe("What you assumed, e.g. pace or rest time, in the app's language (reply_language); empty if nothing"),
});
export type ExerciseToolItem = z.infer<typeof ExerciseToolItem>;

export const LogItemsInput = z.strictObject({
  date: z.string().nullable().describe("YYYY-MM-DD when it happened on an earlier day than the message; otherwise null"),
  time: z.string().nullable().describe("Local time HH:MM when it was stated; otherwise null"),
  foods: z.array(FoodToolItem),
  exercises: z.array(ExerciseToolItem),
});
export type LogItemsInput = z.infer<typeof LogItemsInput>;

export const UpdateEntryInput = z.strictObject({
  entry_id: z.string().describe("The id of the entry to correct, from the context block"),
  foods: z.array(FoodToolItem).describe("The entry's complete corrected food list, including unchanged items"),
  exercises: z.array(ExerciseToolItem).describe("The entry's complete corrected exercise list, including unchanged items"),
});
export type UpdateEntryInput = z.infer<typeof UpdateEntryInput>;

export const MergeEntriesInput = z.strictObject({
  entry_ids: z.array(z.string()).describe("The ids of the entries to combine into one card, from the context block; two or more, all on one day"),
});
export type MergeEntriesInput = z.infer<typeof MergeEntriesInput>;

export const RememberInput = z.strictObject({
  kind: z.enum(MEMORY_KINDS).describe("preference: likes and dislikes; routine: when and how they usually eat or train; plan: something coming up, with until; training: notes on their training, body or progress; commitment: something they decided to do"),
  text: z.string().max(MAX_MEMORY_LENGTH).describe("One short sentence in the app's language (reply_language), about them in the third person, e.g. 'Half marathon on 12 April'"),
  until: z.string().nullable().describe("YYYY-MM-DD: the last day it holds, for a plan or a trip; null while it stays true"),
  replaces: z.string().nullable().describe("The id of a memory this updates or corrects; null for a new one"),
});
export type RememberInput = z.infer<typeof RememberInput>;

const Per100 = z.strictObject({
  kcal: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
  fibre_g: z.number().describe("0 when the label doesn't say"),
  saturated_fat_g: z.number().describe("0 when the label doesn't say"),
  sugars_g: z.number().describe("0 when the label doesn't say"),
  added_sugars_g: z.number().nullable().describe("Only when the label says; null otherwise"),
  salt_g: z.number().describe("Salt; if the label gives sodium only, sodium × 2.5"),
  alcohol_pct: z.number().describe("Alcohol by volume in %; 0 if none"),
  micros: z
    .array(z.strictObject({ nutrient: z.enum(MICROS), amount: z.number().describe("In the unit the nutrient's name ends in") }))
    .describe("Only the vitamins and minerals printed on the label"),
});

/** A product's label as read from a photo (2026-12-08): kept under its barcode so the next scan needs no coach. */
export const SaveProductInput = z.strictObject({
  barcode: z.string().describe("The barcode given in the message context, exactly"),
  name: z.string().describe("The product's name in the app's language (reply_language), without the brand"),
  brand: z.string().describe("The brand as printed; empty if none"),
  unit: z.enum(["g", "ml"]).describe("ml for a drink, otherwise g"),
  serving_g: z.number().nullable().describe("One serving in g or ml, as the label gives it; null if it doesn't"),
  pack_g: z.number().nullable().describe("The whole pack in g or ml; null if not shown"),
  per_100: Per100.describe("Values per 100 g (or 100 ml) as printed; if the label only gives values per serving, convert them to 100 g"),
});
export type SaveProductInput = z.infer<typeof SaveProductInput>;

export const SAVE_PRODUCT_TOOL: AiTool = {
  name: "save_product",
  description:
    "Save a packaged product's nutrition label, read from the photo, under the barcode the person scanned, so scanning it again logs it without you. Call it once, when the context has label_barcode and a nutrition label is legible; log what they ate with log_items as usual.",
  strict: false,
  input_schema: strictJsonSchema(SaveProductInput) as AiTool["input_schema"],
};

/** A finger-prick blood sugar reading typed in the chat (2026-12-24 blood glucose ideas). */
export const LogGlucoseInput = z.strictObject({
  value: z.number().describe("The number as they gave it"),
  unit: z.enum(["mmol/L", "mg/dL"]).describe("The unit they used; when they gave none, mg/dL for a value over 35, otherwise mmol/L"),
  context: z.enum(READING_CONTEXTS).describe("fasting: on waking or before breakfast; before_meal; after_meal: up to about 3 hours after eating; bedtime; other when unclear"),
  date: z.string().nullable().describe("YYYY-MM-DD when it was on an earlier day than the message; otherwise null"),
  time: z.string().nullable().describe("Local time HH:MM when it was stated; otherwise null"),
});
export type LogGlucoseInput = z.infer<typeof LogGlucoseInput>;

export const GLUCOSE_TOOL: AiTool = {
  name: "log_glucose",
  description:
    "Keep a blood sugar reading the person took and tells you (\"glicemia 142 dopo pranzo\", \"7.8 two hours after lunch\"). Never for a value from a lab report, an HbA1c or a hypothetical. Call it once per reading, in the same turn as your reply.",
  strict: false,
  input_schema: strictJsonSchema(LogGlucoseInput) as AiTool["input_schema"],
};

export const ForgetInput = z.strictObject({
  id: z.string().describe("The id of the memory that no longer holds"),
});

/** The tools that only touch memories: a reply that calls only these is done, with no second call to Claude. */
export const SILENT_TOOLS: ReadonlySet<string> = new Set(["remember", "forget"]);

/** Rewrites `type: [X, "null"]` as anyOf, a form strict tool use documents as supported. */
function normalize(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalize);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) out[key] = normalize(value);
  if (Array.isArray(out.type)) {
    const types = out.type as string[];
    const description = out.description;
    delete out.type;
    delete out.description;
    const anyOf = types.map((type) => (type === "null" ? { type: "null" } : { ...out, type }));
    return description === undefined ? { anyOf } : { description, anyOf };
  }
  return out;
}

export function strictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json.$schema;
  return normalize(json) as Record<string, unknown>;
}

// Only one tool can be strict. The API compiles a grammar per strict tool, and both item
// schemas together exceed its limit (400 "The compiled grammar is too large"). log_items,
// used on nearly every message, keeps the guarantee. update_entry's input is still
// validated by UpdateEntryInput like every call, and a bad call goes back to Claude as a
// tool error it can fix.
export const COACH_TOOLS: AiTool[] = [
  {
    name: "log_items",
    description:
      "Record food, drink and/or exercise that the person states they had or did. Call it once for each distinct date and time in the message, with every item that belongs to it. Never use it for questions or hypotheticals.",
    strict: true,
    input_schema: strictJsonSchema(LogItemsInput) as AiTool["input_schema"],
  },
  {
    name: "update_entry",
    description:
      "Correct an entry that is already logged by replacing all of its items. Send the complete corrected list, including the items that did not change.",
    strict: false,
    input_schema: strictJsonSchema(UpdateEntryInput) as AiTool["input_schema"],
  },
  {
    name: "merge_entries",
    description:
      "Combine logged entries into one card when the person asks, e.g. several gym exercises into one session. Items are kept as they are; the earliest entry's time is used.",
    strict: false,
    input_schema: strictJsonSchema(MergeEntriesInput) as AiTool["input_schema"],
  },
];

const FOOD_AMOUNTS = [
  "kcal", "protein_g", "carbs_g", "fat_g", "fibre_g",
  "saturated_fat_g", "sugars_g", "added_sugars_g", "salt_g", "fluid_ml", "alcohol_units",
] as const;
const EXERCISE_OPTIONALS = ["sets", "reps", "weight_kg", "distance_km"] as const;

/** Range checks the schema cannot express under strict tool use. */
export function amountIssues(input: { foods: FoodToolItem[]; exercises: ExerciseToolItem[] }): string[] {
  const issues: string[] = [];
  if (input.foods.length + input.exercises.length === 0) issues.push("at least one food or exercise is required");
  input.foods.forEach((food, i) => {
    if (!food.name.trim()) issues.push(`foods.${i}.name must not be empty`);
    for (const key of FOOD_AMOUNTS) if (food[key] < 0) issues.push(`foods.${i}.${key} must not be negative`);
    if (food.grams !== null && food.grams <= 0) issues.push(`foods.${i}.grams must be positive or null`);
    food.groups.forEach((g, j) => {
      if (g.portions <= 0) issues.push(`foods.${i}.groups.${j}.portions must be positive`);
    });
    food.micros.forEach((m, j) => {
      if (m.amount < 0) issues.push(`foods.${i}.micros.${j}.amount must not be negative`);
    });
    if (new Set(food.micros.map((m) => m.nutrient)).size !== food.micros.length) issues.push(`foods.${i}.micros lists a nutrient twice`);
  });
  input.exercises.forEach((item, i) => {
    if (!item.name.trim()) issues.push(`exercises.${i}.name must not be empty`);
    if (item.duration_min <= 0 || item.duration_min > 1440) issues.push(`exercises.${i}.duration_min must be more than 0 and at most 1440`);
    if (item.met < 1 || item.met > 25) issues.push(`exercises.${i}.met must be between 1 and 25`);
    for (const key of EXERCISE_OPTIONALS) {
      const value = item[key];
      if (value !== null && value <= 0) issues.push(`exercises.${i}.${key} must be positive or null`);
    }
  });
  return issues;
}

export const MEMORY_TOOLS: AiTool[] = [
  {
    name: "remember",
    description:
      "Silently save, or update, one lasting fact about the person for later days: a preference, a routine, a plan coming up, a training note or a commitment. Never a health condition, medication, allergy or test result. Call it in the same turn as your reply.",
    strict: false,
    input_schema: strictJsonSchema(RememberInput) as AiTool["input_schema"],
  },
  {
    name: "forget",
    description: "Silently delete a memory that no longer holds or that they ask you to forget. Call it in the same turn as your reply.",
    strict: false,
    input_schema: strictJsonSchema(ForgetInput) as AiTool["input_schema"],
  },
];
