import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../deps.ts";
import { registerAccountRoutes } from "./account.ts";
import { registerCompanionRoutes } from "./companion.ts";
import { registerDayRoutes } from "./days.ts";
import { registerEntryRoutes } from "./entries.ts";
import { registerHealth } from "./health.ts";
import { registerInsightRoutes } from "./insights.ts";
import { registerMemoryRoutes } from "./memories.ts";
import { registerMessageRoutes } from "./messages.ts";
import { registerPhotoRoutes } from "./photos.ts";
import { registerProductRoutes } from "./products.ts";
import { registerProfileRoutes } from "./profile.ts";
import { registerRecordRoutes } from "./records.ts";
import { registerFrequentRoutes } from "./frequent.ts";
import { registerRegularRoutes } from "./regulars.ts";
import { registerTipRoutes } from "./tips.ts";

export function registerRoutes(app: FastifyInstance, deps: AppDeps): void {
  registerHealth(app);
  registerAccountRoutes(app, deps);
  registerProfileRoutes(app, deps);
  registerDayRoutes(app, deps);
  registerEntryRoutes(app, deps);
  registerMessageRoutes(app, deps);
  registerPhotoRoutes(app, deps);
  registerRegularRoutes(app, deps);
  registerFrequentRoutes(app, deps);
  registerInsightRoutes(app, deps);
  registerCompanionRoutes(app, deps);
  registerRecordRoutes(app, deps);
  registerTipRoutes(app, deps);
  registerMemoryRoutes(app, deps);
  registerProductRoutes(app, deps);
}
