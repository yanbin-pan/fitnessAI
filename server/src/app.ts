import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import { AuthError } from "./auth/access.ts";
import type { Identity } from "./auth/access.ts";
import type { AppDeps } from "./deps.ts";
import { LOGGER } from "./logging.ts";
import { personLabels } from "./metrics.ts";
import type { Person } from "./people/people.ts";
import { answerError } from "./routes/http.ts";
import { registerRoutes } from "./routes/index.ts";

declare module "fastify" {
  interface FastifyRequest {
    identity: Identity | null;
    /** The signed-in person's data, set with the identity (2.2 §4). */
    person: Person | null;
  }
}

function pathOf(url: string): string {
  const query = url.indexOf("?");
  return query === -1 ? url : url.slice(0, query);
}

/** True for "/api" itself and everything under "/api/". */
function isApi(path: string | undefined): boolean {
  return path === "/api" || (path?.startsWith("/api/") ?? false);
}

/** Hashed build assets never change; everything else (index.html, sw.js, the manifest) must revalidate. */
export function cacheControlFor(filePath: string): string {
  return /[\\/]assets[\\/]/.test(filePath) ? "public, max-age=31536000, immutable" : "no-cache";
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ? { ...LOGGER, ...(deps.logStream ? { stream: deps.logStream } : {}) } : false,
    bodyLimit: 1_048_576,
  });
  app.decorateRequest("identity", null);
  app.decorateRequest("person", null);

  if (deps.metrics) {
    const requests = deps.metrics.httpRequests;
    const duration = deps.metrics.httpDuration;
    const byPerson = deps.metrics.requestsByPerson;
    const names = deps.metrics.names;
    app.addHook("onResponse", async (req, reply) => {
      // The route pattern, not the URL, keeps label cardinality bounded.
      const route = req.routeOptions.url ?? "unmatched";
      requests.inc({ method: req.method, route, status: String(reply.statusCode) });
      duration.observe({ method: req.method, route }, reply.elapsedTime / 1000);
      // Only a signed-in person's request has a person: the health probe, the PWA's files and refused tokens have none (2.2 §8).
      // A stream the phone drops before it ends is not counted: onResponse fires on finish or error, as with the route metrics.
      if (req.person) byPerson.inc(personLabels(req.person, names));
    });
  }

  // Fail closed: everything under /api except the health probe needs a signed-in person's
  // Access token (spec §13) or, from the native apps, a session from Sign in with Apple. Signing in itself is public. A refusal carries no body.
  // The router decodes percent-escapes and absolute-form targets before matching
  // ("/%61pi/x" reaches /api/x), so the matched route counts as well as the raw path.
  app.addHook("onRequest", async (req, reply) => {
    const route = req.routeOptions.url;
    if (route === "/api/health" || route === "/api/auth/apple") return;
    if (!isApi(route) && !isApi(pathOf(req.url))) return;
    // The native apps send our own session as a bearer token; the web app behind Cloudflare sends Access's assertion.
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    const sessions = bearer && deps.appleSignIn ? deps.appleSignIn.sessions : null;
    const header = req.headers["cf-access-jwt-assertion"];
    const token = sessions ? bearer! : typeof header === "string" ? header : "";
    let identity: Identity;
    try {
      identity = await (sessions ?? deps.verifier).verify(token);
    } catch (err) {
      // Say why, never what: no token, email or payload. Requests without a token (probes,
      // stray scanners) stay quiet. jose's claim errors carry the payload, so never log `err`.
      if (token) {
        const e = err as { code?: unknown; claim?: unknown; name?: unknown };
        req.log.warn({ reason: e.code ?? e.name, claim: e.claim, detail: err instanceof AuthError ? err.message : undefined }, "access token refused");
      }
      return reply.code(401).send();
    }
    req.identity = identity;
    // Opens the person's database on their first request. Everything a route reads or writes is theirs alone.
    req.person = deps.people.personFor(identity);
  });

  app.setErrorHandler(answerError);

  registerRoutes(app, deps);

  const webDist = deps.webDist && fs.existsSync(deps.webDist) ? deps.webDist : null;
  if (webDist) {
    void app.register(fastifyStatic, {
      root: webDist,
      wildcard: true,
      setHeaders: (res, filePath) => res.header("cache-control", cacheControlFor(filePath)),
    });
  }

  // Unknown GETs outside /api/ are client-side routes of the PWA: answer with index.html.
  app.setNotFoundHandler((req, reply) => {
    if (!webDist || req.method !== "GET" || isApi(pathOf(req.url))) {
      return reply.code(404).send({ error: "not_found" });
    }
    return reply.header("cache-control", "no-cache").sendFile("index.html");
  });

  return app;
}
