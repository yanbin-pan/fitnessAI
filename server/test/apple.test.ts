import { exportJWK, generateKeyPair, SignJWT } from "jose";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { AuthError } from "../src/auth/access.ts";
import { admit, APPLE_ISSUER, createAppleSignIn } from "../src/auth/apple.ts";
import type { AppleConfig } from "../src/auth/apple.ts";
import { buildApp } from "../src/app.ts";
import { ConfigError, loadConfig } from "../src/config.ts";
import { personPaths } from "../src/db/location.ts";
import { personKey } from "../src/people/people.ts";
import { makeAccess, testPeople } from "./helpers.ts";

const BUNDLE = "app.zabaione.ios";
const SECRET = "x".repeat(40);
const LIST = { ownerEmail: "owner@example.com", allowedEmails: ["friend@example.com"] };

/** A stand-in for Apple: a key pair, the config that trusts it, and a minter of identity tokens. */
async function fakeApple() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "apple-test", alg: "RS256" };
  const config: AppleConfig = { clientIds: [BUNDLE], sessionSecret: SECRET, testJwks: JSON.stringify({ keys: [jwk] }) };
  const token = (claims: { email?: string | null; verified?: unknown; aud?: string; iss?: string; exp?: number } = {}) => {
    const payload: Record<string, unknown> = { sub: "001234.abcd" };
    if (claims.email !== null) payload.email = claims.email ?? "owner@example.com";
    payload.email_verified = claims.verified ?? "true";
    return new SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: "apple-test" })
      .setIssuer(claims.iss ?? APPLE_ISSUER)
      .setAudience(claims.aud ?? BUNDLE)
      .setIssuedAt()
      .setExpirationTime(claims.exp ?? "10m")
      .sign(privateKey);
  };
  return { config, token };
}

describe("admit", () => {
  it("lets in the owner and listed guests, whatever the case, and no one else", () => {
    expect(admit(" Owner@Example.com ", LIST)).toEqual({ email: "owner@example.com", owner: true });
    expect(admit("FRIEND@example.com", LIST)).toEqual({ email: "friend@example.com", owner: false });
    expect(() => admit("stranger@example.com", LIST)).toThrow("not on the list");
    expect(() => admit("  ", LIST)).toThrow(AuthError);
  });
});

describe("createAppleSignIn", () => {
  it("accepts Apple's token for our bundle id and a verified email on the list", async () => {
    const apple = await fakeApple();
    const signIn = createAppleSignIn(apple.config, LIST);
    await expect(signIn.verifyApple(await apple.token())).resolves.toEqual({ email: "owner@example.com", owner: true });
    await expect(signIn.verifyApple(await apple.token({ email: "friend@example.com", verified: true }))).resolves.toEqual({ email: "friend@example.com", owner: false });
  });

  it("refuses another app's token, another issuer, an unverified or missing email, and strangers", async () => {
    const apple = await fakeApple();
    const signIn = createAppleSignIn(apple.config, LIST);
    await expect(signIn.verifyApple(await apple.token({ aud: "com.other.app" }))).rejects.toThrow();
    await expect(signIn.verifyApple(await apple.token({ iss: "https://evil.example.com" }))).rejects.toThrow();
    await expect(signIn.verifyApple(await apple.token({ verified: "false" }))).rejects.toThrow("no verified email");
    await expect(signIn.verifyApple(await apple.token({ email: null }))).rejects.toThrow("no verified email");
    await expect(signIn.verifyApple(await apple.token({ email: "stranger@example.com" }))).rejects.toThrow("not on the list");
  });

  it("refuses a token signed by someone other than Apple", async () => {
    const apple = await fakeApple();
    const impostor = await fakeApple();
    await expect(createAppleSignIn(apple.config, LIST).verifyApple(await impostor.token())).rejects.toThrow();
  });

  it("issues sessions that last 90 days and are checked against the list on every use", async () => {
    const apple = await fakeApple();
    let now = new Date("2026-12-11T10:00:00Z");
    const signIn = createAppleSignIn(apple.config, LIST, { now: () => now });
    const session = await signIn.issue({ email: "friend@example.com", owner: false });
    expect(session.expiresAt).toBe("2027-03-11T10:00:00.000Z");
    await expect(signIn.sessions.verify(session.token)).resolves.toEqual({ email: "friend@example.com", owner: false });
    // Taken off the list: the same session no longer works.
    const narrowed = createAppleSignIn(apple.config, { ...LIST, allowedEmails: [] }, { now: () => now });
    await expect(narrowed.sessions.verify(session.token)).rejects.toThrow("not on the list");
    now = new Date("2027-03-12T10:00:00Z");
    await expect(signIn.sessions.verify(session.token)).rejects.toMatchObject({ code: "ERR_JWT_EXPIRED" });
  });

  it("never accepts Apple's own token, or one signed with another secret, as a session", async () => {
    const apple = await fakeApple();
    const signIn = createAppleSignIn(apple.config, LIST);
    await expect(signIn.sessions.verify(await apple.token())).rejects.toThrow();
    const other = createAppleSignIn({ ...apple.config, sessionSecret: "y".repeat(40) }, LIST);
    const forged = await other.issue({ email: "owner@example.com", owner: true });
    await expect(signIn.sessions.verify(forged.token)).rejects.toThrow();
  });
});

async function appleApp() {
  const apple = await fakeApple();
  const access = await makeAccess("owner@example.com", ["friend@example.com"]);
  const { dataDir, people } = testPeople("owner@example.com");
  const appleSignIn = createAppleSignIn(apple.config, LIST);
  const app = buildApp({ people, verifier: access.verifier, appleSignIn, now: () => new Date(), webDist: null, ai: null, coachBudgetMs: 90_000, callCaps: { owner: 10, guest: 10 } });
  await app.ready();
  const signIn = async (email: string) => {
    const res = await app.inject({ method: "POST", url: "/api/auth/apple", payload: { identityToken: await apple.token({ email }) } });
    return { res, bearer: { authorization: `Bearer ${res.json<{ token?: string }>().token}` } };
  };
  return { app, people, dataDir, access, signIn, close: async () => { await app.close(); people.close(); } };
}

describe("Sign in with Apple routes", () => {
  it("signs a listed person in and their session reaches the API", async () => {
    const t = await appleApp();
    const { res, bearer } = await t.signIn("friend@example.com");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ owner: false, expiresAt: expect.any(String) });
    expect((await t.app.inject({ method: "GET", url: "/api/memories", headers: bearer })).statusCode).not.toBe(401);
    expect((await t.app.inject({ method: "GET", url: "/api/memories", headers: { authorization: "Bearer nonsense" } })).statusCode).toBe(401);
    await t.close();
  });

  it("answers not_invited for someone off the list and 401 for a bad token", async () => {
    const t = await appleApp();
    const stranger = await t.signIn("stranger@example.com");
    expect(stranger.res.statusCode).toBe(403);
    expect(stranger.res.json()).toEqual({ error: "not_invited" });
    const bad = await t.app.inject({ method: "POST", url: "/api/auth/apple", payload: { identityToken: "not.a.jwt" } });
    expect(bad.statusCode).toBe(401);
    expect((await t.app.inject({ method: "POST", url: "/api/auth/apple", payload: {} })).statusCode).toBe(400);
    await t.close();
  });

  it("still serves the web app's Access sign-in beside it", async () => {
    const t = await appleApp();
    const headers = { "cf-access-jwt-assertion": await t.access.token() };
    expect((await t.app.inject({ method: "GET", url: "/api/memories", headers })).statusCode).not.toBe(401);
    await t.close();
  });

  it("is off where Sign in with Apple isn't configured", async () => {
    const access = await makeAccess();
    const { people } = testPeople("owner@example.com");
    const app = buildApp({ people, verifier: access.verifier, now: () => new Date(), webDist: null, ai: null, coachBudgetMs: 90_000, callCaps: { owner: 10, guest: 10 } });
    expect((await app.inject({ method: "POST", url: "/api/auth/apple", payload: { identityToken: "x" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/memories", headers: { authorization: "Bearer x" } })).statusCode).toBe(401);
    await app.close();
    people.close();
  });
});

describe("DELETE /api/account", () => {
  it("deletes a guest's whole folder after an explicit confirm", async () => {
    const t = await appleApp();
    const { bearer } = await t.signIn("friend@example.com");
    await t.app.inject({ method: "GET", url: "/api/memories", headers: bearer });
    const dir = personPaths(t.dataDir, personKey("friend@example.com")).dir;
    expect(fs.existsSync(dir)).toBe(true);
    expect((await t.app.inject({ method: "DELETE", url: "/api/account", headers: bearer, payload: {} })).statusCode).toBe(400);
    expect(fs.existsSync(dir)).toBe(true);
    expect((await t.app.inject({ method: "DELETE", url: "/api/account", headers: bearer, payload: { confirm: "DELETE" } })).statusCode).toBe(204);
    expect(fs.existsSync(dir)).toBe(false);
    expect(t.people.keys()).not.toContain(personKey("friend@example.com"));
    await t.close();
  });

  it("refuses to delete the owner's account", async () => {
    const t = await appleApp();
    const { bearer } = await t.signIn("owner@example.com");
    const res = await t.app.inject({ method: "DELETE", url: "/api/account", headers: bearer, payload: { confirm: "DELETE" } });
    expect(res.statusCode).toBe(403);
    expect(fs.existsSync(personPaths(t.dataDir, personKey("owner@example.com")).dir)).toBe(true);
    await t.close();
  });

  it("needs a signed-in person", async () => {
    const t = await appleApp();
    expect((await t.app.inject({ method: "DELETE", url: "/api/account", payload: { confirm: "DELETE" } })).statusCode).toBe(401);
    await t.close();
  });
});

describe("loadConfig with Sign in with Apple", () => {
  const apple = { NODE_ENV: "production", OWNER_EMAIL: "Owner@Example.com", APPLE_CLIENT_IDS: " app.zabaione.ios, app.zabaione.ios.watchkitapp ", SESSION_SECRET: SECRET };

  it("starts without Cloudflare Access when Apple sign-in is set", () => {
    const c = loadConfig({ ...apple, ALLOWED_EMAILS: "Friend@example.com" });
    expect(c.access).toBeNull();
    expect(c.apple).toEqual({ clientIds: ["app.zabaione.ios", "app.zabaione.ios.watchkitapp"], sessionSecret: SECRET, testJwks: null });
    expect(c.allowedEmails).toEqual(["friend@example.com"]);
    expect(c.ownerEmail).toBe("owner@example.com");
  });

  it("refuses half a setup, a short secret, or no owner", () => {
    expect(() => loadConfig({ ...apple, SESSION_SECRET: "" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...apple, APPLE_CLIENT_IDS: " , " })).toThrow(ConfigError);
    expect(() => loadConfig({ ...apple, SESSION_SECRET: "short" })).toThrow("at least 32");
    expect(() => loadConfig({ ...apple, OWNER_EMAIL: "" })).toThrow(ConfigError);
  });

  it("only reads APPLE_TEST_JWKS outside production", () => {
    expect(loadConfig({ ...apple, APPLE_TEST_JWKS: "{}" }).apple?.testJwks).toBeNull();
    expect(loadConfig({ ...apple, NODE_ENV: "test", APPLE_TEST_JWKS: "{}" }).apple?.testJwks).toBe("{}");
  });
});
