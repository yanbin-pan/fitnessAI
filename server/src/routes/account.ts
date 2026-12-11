import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../deps.ts";
import { AuthError } from "../auth/access.ts";
import { forRequest } from "../deps.ts";
import { shortKey } from "../people/people.ts";
import { parseBody } from "./http.ts";

// Signing in from the native apps, and deleting an account from inside them (App Store guideline 5.1.1(v)).

const AppleSignInBody = z.object({ identityToken: z.string().min(1).max(8192) }).strict();
const DeleteAccountBody = z.object({ confirm: z.literal("DELETE") }).strict();

export function registerAccountRoutes(app: FastifyInstance, appDeps: AppDeps): void {
  // Public: the sign-in hook lets this one through, since it is how a session starts.
  app.post("/api/auth/apple", async (req, reply) => {
    const apple = appDeps.appleSignIn;
    if (!apple) return reply.code(404).send({ error: "not_found" });
    const body = parseBody(AppleSignInBody, req.body, reply);
    if (!body) return reply;
    try {
      const identity = await apple.verifyApple(body.identityToken);
      const session = await apple.issue(identity);
      return { token: session.token, expiresAt: session.expiresAt, owner: identity.owner };
    } catch (err) {
      // As the hook: say why, never what. "not on the list" is the one reason the app shows the person (invite only).
      const e = err as { code?: unknown; name?: unknown };
      req.log.warn({ reason: e.code ?? e.name, detail: err instanceof AuthError ? err.message : undefined }, "apple sign-in refused");
      const notInvited = err instanceof AuthError && err.message === "not on the list";
      return reply.code(notInvited ? 403 : 401).send(notInvited ? { error: "not_invited" } : undefined);
    }
  });

  // Deletes everything the person has here: both databases, photos and snapshots. The owner's account is refused, so the
  // person who runs the server can never wipe it by accident; guests and App Store users can always delete theirs.
  app.delete("/api/account", async (req, reply) => {
    const deps = forRequest(appDeps, req);
    if (!parseBody(DeleteAccountBody, req.body, reply)) return reply;
    if (deps.person.owner) return reply.code(403).send({ error: "owner_account" });
    appDeps.people.remove(deps.person.key);
    req.log.info({ person: shortKey(deps.person.key) }, "account deleted");
    return reply.code(204).send();
  });
}
