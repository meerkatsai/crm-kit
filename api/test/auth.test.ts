// Sign-in routes and the Neon Auth client, without a database or a real Neon Auth.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createApp } from "../src/app.js";
import { Identities } from "../src/auth/identity.js";
import { NeonAuthClient, NeonAuthError, type NeonAuthApi } from "../src/auth/neon-auth.js";
import type { Db } from "../src/db.js";

const SESSION = { sessionKey: "ns1.test" };

function appWith(neonAuth: Partial<NeonAuthApi>) {
  const auth = neonAuth as NeonAuthApi;
  const app = createApp({ db: {} as Db, identities: new Identities(auth), neonAuth: auth, corsOrigins: [], maxOwnedOrgs: 5 });
  return async (path: string, body: unknown) => {
    const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
}
const refuse = (status: number, code: string) => async () => { throw new NeonAuthError(status, code, code); };
const person = { name: "Priya", email: "Priya@Example.com", password: "long-enough-password" };

describe("sign-in routes with email verification", () => {
  test("sign-up starts a session when no verification is needed", async () => {
    const post = appWith({ signUp: async () => SESSION });
    assert.deepEqual(await post("/auth/sign-up", person), { status: 201, json: { session: "ns1.test" } });
  });

  test("sign-up asks for the emailed code when the branch requires verification", async () => {
    const post = appWith({ signUp: async () => null });
    assert.deepEqual(await post("/auth/sign-up", person), { status: 202, json: { verify: true, email: "priya@example.com" } });
  });

  test("signing in before verifying says so, so the app can ask for the code", async () => {
    const r = await appWith({ signIn: refuse(403, "EMAIL_NOT_VERIFIED") })("/auth/sign-in", person);
    assert.equal(r.status, 403);
    assert.deepEqual(r.json.details, { verify: true });
  });

  test("the right code signs them in, or tells them to sign in", async () => {
    let seen: unknown;
    const post = appWith({ verifyEmail: async (input) => { seen = input; return SESSION; } });
    assert.deepEqual(await post("/auth/verify-email", { email: "priya@example.com", code: " 123456 " }), { status: 200, json: { session: "ns1.test" } });
    assert.deepEqual(seen, { email: "priya@example.com", otp: "123456" });
    assert.deepEqual(await appWith({ verifyEmail: async () => null })("/auth/verify-email", { email: "priya@example.com", code: "123456" }),
      { status: 200, json: { verified: true } });
  });

  test("a wrong, expired or overused code gets a plain answer", async () => {
    const body = { email: "priya@example.com", code: "123456" };
    assert.match((await appWith({ verifyEmail: refuse(400, "INVALID_OTP") })("/auth/verify-email", body)).json.error, /isn't right/);
    assert.match((await appWith({ verifyEmail: refuse(400, "OTP_EXPIRED") })("/auth/verify-email", body)).json.error, /expired/);
    assert.equal((await appWith({ verifyEmail: refuse(403, "TOO_MANY_ATTEMPTS") })("/auth/verify-email", body)).status, 429);
    assert.equal((await appWith({})("/auth/verify-email", { email: "priya@example.com", code: "abc" })).status, 400);
  });

  test("a new code can be sent", async () => {
    let to = "";
    const r = await appWith({ sendVerificationCode: async (email) => { to = email; } })("/auth/resend-code", { email: "Priya@Example.com" });
    assert.deepEqual(r, { status: 200, json: { ok: true } });
    assert.equal(to, "priya@example.com");
  });
});

describe("Neon Auth client", () => {
  const BASE = "https://auth.test/neondb/auth";
  const client = (reply: (path: string, body: any) => Response) => new NeonAuthClient({
    baseUrl: BASE, origin: "https://api.test", keys: async () => { throw new Error("unused"); },
    fetchImpl: (async (url: string, init: RequestInit) => reply(url.slice(BASE.length), JSON.parse(String(init.body)))) as typeof fetch,
  });
  const json = (body: unknown, cookie?: string) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json", ...(cookie ? { "set-cookie": `${cookie}; Path=/; HttpOnly` } : {}) } });

  test("sign-up with verification required returns no session", async () => {
    assert.equal(await client(() => json({ token: null, user: { emailVerified: false } })).signUp({ email: "a@b.test", password: "x", name: "A" }), null);
  });

  test("a sign-up that should have started a session but didn't is an error", async () => {
    await assert.rejects(client(() => json({ token: null, user: { emailVerified: true } })).signUp({ email: "a@b.test", password: "x", name: "A" }), /NO_SESSION|no session/);
  });

  test("verifying calls Neon Auth's email OTP endpoint and keeps the session it starts", async () => {
    let call: [string, unknown] | undefined;
    const session = await client((path, body) => { call = [path, body]; return json({ status: true }, "__Secure-neon-auth.session_token=abc.def"); })
      .verifyEmail({ email: "a@b.test", otp: "123456" });
    assert.deepEqual(call, ["/email-otp/verify-email", { email: "a@b.test", otp: "123456" }]);
    assert.ok(session?.sessionKey.startsWith("ns1."));
  });

  test("a new code is requested as an email-verification code", async () => {
    let call: [string, unknown] | undefined;
    await client((path, body) => { call = [path, body]; return json({ success: true }); }).sendVerificationCode("a@b.test");
    assert.deepEqual(call, ["/email-otp/send-verification-otp", { email: "a@b.test", type: "email-verification" }]);
  });
});
