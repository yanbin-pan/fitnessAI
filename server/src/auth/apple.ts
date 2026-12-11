import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import type { JWTVerifyGetKey } from "jose";
import { AuthError } from "./access.ts";
import type { Identity, Verifier } from "./access.ts";

// Sign in with Apple for the native iOS and watchOS apps (native iOS plan, 2026-12-10). The app sends Apple's identity
// token once; the server checks it against Apple's keys, admits the email if it is on the list, and answers with a
// session token of its own that the app keeps in the Keychain and sends as `Authorization: Bearer`.

export const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_KEYS = new URL("https://appleid.apple.com/auth/keys");
/** Who our own session tokens say they come from, so they can never be confused with Apple's or Cloudflare's. */
export const SESSION_ISSUER = "zabaione";
const SESSION_AUDIENCE = "zabaione-app";
/** How long a session lasts before the app has to sign in with Apple again. */
export const SESSION_DAYS = 90;

export interface AppleConfig {
  /** The bundle ids Apple's tokens may be minted for (APPLE_CLIENT_IDS): the iOS app's, and the watch app's if it signs in itself. */
  clientIds: readonly string[];
  /** The HMAC key for session tokens (SESSION_SECRET), at least 32 characters. */
  sessionSecret: string;
  /** A JSON key set that replaces Apple's: for tests only; always null in production. */
  testJwks: string | null;
}

/** Who may sign in: the owner and the guests on the list (2.2 §3). Shared by every way of signing in. */
export interface Admission {
  ownerEmail: string;
  allowedEmails: readonly string[];
}

/** The email as an identity, or AuthError when it is not the owner's and not on the list. */
export function admit(email: string, list: Admission): Identity {
  const normalised = email.trim().toLowerCase();
  if (!normalised) throw new AuthError("the token carries no email claim");
  const owner = normalised === list.ownerEmail;
  if (!owner && !list.allowedEmails.includes(normalised)) throw new AuthError("not on the list");
  return { email: normalised, owner };
}

export interface AppleSignIn {
  /** Checks Apple's identity token and returns the person it names, if they may sign in. */
  verifyApple(identityToken: string): Promise<Identity>;
  /** A session token for this person, and when it expires. */
  issue(identity: Identity): Promise<{ token: string; expiresAt: string }>;
  /** The `Authorization: Bearer` verifier: our own session tokens only. */
  sessions: Verifier;
}

export function createAppleSignIn(config: AppleConfig, list: Admission, opts: { keys?: JWTVerifyGetKey; now?: () => Date } = {}): AppleSignIn {
  const keys = opts.keys ?? (config.testJwks ? createLocalJWKSet(JSON.parse(config.testJwks)) : createRemoteJWKSet(APPLE_KEYS));
  const now = opts.now ?? (() => new Date());
  const secret = new TextEncoder().encode(config.sessionSecret);
  const seconds = () => Math.floor(now().getTime() / 1000);

  return {
    async verifyApple(identityToken) {
      const { payload } = await jwtVerify(identityToken, keys, {
        issuer: APPLE_ISSUER,
        audience: [...config.clientIds],
        requiredClaims: ["exp", "sub"],
        currentDate: now(),
      });
      // Apple sends email_verified as a boolean or as the string "true", depending on the token's age.
      const verified = payload.email_verified === true || payload.email_verified === "true";
      if (typeof payload.email !== "string" || !verified) throw new AuthError("the token carries no verified email");
      return admit(payload.email, list);
    },
    async issue(identity) {
      const expires = seconds() + SESSION_DAYS * 86_400;
      const token = await new SignJWT({ email: identity.email })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer(SESSION_ISSUER)
        .setAudience(SESSION_AUDIENCE)
        .setIssuedAt(seconds())
        .setExpirationTime(expires)
        .sign(secret);
      return { token, expiresAt: new Date(expires * 1000).toISOString() };
    },
    sessions: {
      async verify(token) {
        const { payload } = await jwtVerify(token, secret, {
          issuer: SESSION_ISSUER,
          audience: SESSION_AUDIENCE,
          algorithms: ["HS256"],
          requiredClaims: ["exp"],
          currentDate: now(),
        });
        // Checked again on every request, so taking someone off the list locks them out at once, session or not.
        return admit(typeof payload.email === "string" ? payload.email : "", list);
      },
    },
  };
}
