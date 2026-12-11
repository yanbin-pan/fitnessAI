import type { FastifyRequest } from "fastify";
import type { AiClient } from "./ai/client.ts";
import type { Verifier } from "./auth/access.ts";
import type { AppleSignIn } from "./auth/apple.ts";
import type { Sql } from "./db/types.ts";
import type { Metrics } from "./metrics.ts";
import type { People, Person } from "./people/people.ts";
import type { ProductLookup } from "./products/off.ts";
import type { WeatherSource } from "./weather/openMeteo.ts";

/** Everything the HTTP layer needs, injected so tests can replace any of it. */
export interface AppDeps {
  /** Everyone's data: a database and a photo folder per person (2.2 §4). */
  people: People;
  /** Cloudflare Access: the web app's sign-in (`Cf-Access-Jwt-Assertion`). */
  verifier: Verifier;
  /** Sign in with Apple and its sessions (`Authorization: Bearer`) for the native apps; null or absent where it is off. */
  appleSignIn?: AppleSignIn | null;
  now: () => Date;
  /** The built PWA (web/dist); null in development and in tests. */
  webDist: string | null;
  /** Null when ANTHROPIC_API_KEY is unset: the coach is off, manual logging still works. */
  ai: AiClient | null;
  /** Total time one coach message may take; under Cloudflare's 100 s proxy timeout. */
  coachBudgetMs: number;
  /** Model calls a day: the owner's cap and each guest's (2.2 §6). */
  callCaps: { owner: number; guest: number };
  logger?: boolean;
  /** Tests only: where log lines go when logger is on. */
  logStream?: { write(line: string): void };
  metrics?: Metrics;
  /** Where barcodes are looked up: Open Food Facts unless a test replaces it. */
  productLookup?: ProductLookup;
  /** Where weather and city search come from: Open-Meteo unless a test replaces it. */
  weather?: WeatherSource;
  /** How often a live-steps stream says it is still there (spec §6.3); 15 s unless a test changes it. */
  streamKeepAliveMs?: number;
}

/** What a route works with: the app's dependencies, with the signed-in person's database and photos. */
export interface RequestDeps extends Omit<AppDeps, "people"> {
  person: Person;
  db: Sql;
  /** This person's health records: health.db (2026-10-19 health tab design §1). */
  health: Sql;
  /** Where this person's photos live: <DATA_DIR>/users/<key>/photos (spec §6.5). */
  photoDir: string;
}

/** The app's dependencies for this request's person. Every /api route runs after the sign-in hook has set one. */
export function forRequest(deps: AppDeps, req: FastifyRequest): RequestDeps {
  const person = req.person;
  if (!person) throw new Error("this request has no signed-in person");
  return { ...deps, person, db: person.db, health: person.health, photoDir: person.photoDir };
}
