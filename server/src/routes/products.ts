import type { FastifyInstance } from "fastify";
import { buildDayView, ensureDay } from "../days/days.ts";
import { starterFor } from "../days/featured.ts";
import { forRequest } from "../deps.ts";
import type { AppDeps } from "../deps.ts";
import { foodData } from "../log/convert.ts";
import { getEntry, insertEntry } from "../log/entries.ts";
import type { FoodItemData } from "../log/entries.ts";
import { withCatalogue } from "../products/catalogue.ts";
import { openFoodFacts } from "../products/off.ts";
import { cachedProduct, findProduct } from "../products/products.ts";
import { getProfile } from "../profile/profile.ts";
import { BARCODE, MAX_BACKDATE_DAYS, ProductLogInput, daysBetween, productItem } from "../shared.ts";
import type { EntryResult, Product } from "../shared.ts";
import { todayIn, zonedTimeToInstant } from "../time.ts";
import { parseBody } from "./http.ts";

// Barcode scanning (2026-12-07): a product sheet from a scan, and logging what was picked with no coach, so no tokens
// (a name missing in the app's language is translated once per product, the only model call).

export function registerProductRoutes(app: FastifyInstance, appDeps: AppDeps): void {
  app.get<{ Params: { barcode: string } }>("/api/products/:barcode", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    if (!BARCODE.test(req.params.barcode)) return reply.code(404).send({ error: "not_found" });
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    const now = deps.now();
    const outcome = await findProduct(
      {
        db: deps.db,
        lookup: withCatalogue(deps.productLookup ?? openFoodFacts, deps.catalogue),
        ai: deps.ai,
        dailyCallCap: deps.person.owner ? deps.callCaps.owner : deps.callCaps.guest,
        now,
        today: todayIn(profile.timezone, now),
        language: profile.language,
      },
      req.params.barcode,
    );
    if (!outcome.ok) return reply.code(outcome.error === "not_found" ? 404 : 503).send({ error: outcome.error });
    return outcome.product satisfies Product;
  });

  // One entry for everything scanned together. The entry id is made on the phone, so a repeat after a lost reply logs once.
  app.post("/api/products/log", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    const input = parseBody(ProductLogInput, req.body, reply);
    if (!input) return reply;
    const profile = getProfile(deps.db);
    if (!profile) return reply.code(409).send({ error: "no_profile" });
    const now = deps.now();
    const nowIso = now.toISOString();
    const today = todayIn(profile.timezone, now);
    if (!getEntry(deps.db, input.id)) {
      if (input.date > today) return reply.code(400).send({ error: "future_date" });
      if (daysBetween(input.date, today) > MAX_BACKDATE_DAYS) return reply.code(400).send({ error: "too_old" });
      const foods: FoodItemData[] = [];
      for (const item of input.items) {
        const product = cachedProduct(deps.db, item.barcode, profile.language);
        if (!product) return reply.code(404).send({ error: "not_found", barcode: item.barcode });
        foods.push(foodData(productItem(product, item.grams, item.quantity)));
      }
      const loggedAt = input.date === today ? now : zonedTimeToInstant(input.date, "12:00", profile.timezone);
      deps.db.transaction((tx) => {
        ensureDay(tx, profile, input.date, nowIso);
        insertEntry(tx, { id: input.id, date: input.date, logged_at: loggedAt.toISOString(), source: "barcode", message_id: null, foods, exercises: [] }, nowIso);
      });
      reply.code(201);
    }
    const entry = getEntry(deps.db, input.id);
    if (!entry) throw new Error(`entry ${input.id} disappeared`);
    const result: EntryResult = { entry, day: buildDayView(deps.db, profile, entry.date, today, nowIso, starterFor(deps.person.owner), deps.health) };
    return result;
  });
}
