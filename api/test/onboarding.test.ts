// Voice onboarding, end to end against a real Neon branch: About you → Tayra's call (the voice
// service is stood in for) → the draft setup → Apply. DESTRUCTIVE like api.test.ts: it rebuilds
// schema crm, so only on a throwaway branch.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import pg from "pg";
import { migrate } from "../../db/migrate.mjs";
import { createApp } from "../src/app.js";
import { Identities } from "../src/auth/identity.js";
import { NeonAuthClient } from "../src/auth/neon-auth.js";
import { Db } from "../src/db.js";
import { companyDomain, isPublicAddress, readMeta } from "../src/onboarding/website.js";

const ownerUrl = process.env.CRM_TEST_DATABASE_URL;
const apiUrl = process.env.CRM_TEST_API_DATABASE_URL;
if (!ownerUrl || !apiUrl || process.env.CRM_TEST_ALLOW_RESET !== "1") {
  throw new Error("Set CRM_TEST_DATABASE_URL, CRM_TEST_API_DATABASE_URL and CRM_TEST_ALLOW_RESET=1 (throwaway branch only).");
}

const SECRET = "s".repeat(40);
type Json = Record<string, any>;
let app: ReturnType<typeof createApp>, noVoice: ReturnType<typeof createApp>;
let db: Db;
let alice: string, bob: string, dee: string, sam: string, samUnverified: string;
let staffApp: ReturnType<typeof createApp>, domainStaffApp: ReturnType<typeof createApp>;
const calls: { sessionId: string; token: string; to: string; engine?: string | null }[] = [];
const lookups: string[] = [];

async function req(a: typeof app, token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await a.request(path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json()) as Json };
}
const call = (token: string | null, method: string, path: string, body?: unknown) => req(app, token, method, path, body);
/** As the voice service: the shared secret, and the call's own token. */
const voice = (token: string, method: string, path: string, body?: unknown, secret = SECRET) =>
  req(app, token, method, path, body, { "x-voice-secret": secret });

const INDIA = { country: "IN", currency: "INR", timezone: "Asia/Kolkata", dateFormat: "DD/MM/YYYY", numberFormat: "en-IN", workingDays: [1, 2, 3, 4, 5, 6], weekStart: 1 };
const about = (over: Json = {}) => ({ company: "Alpha Pharma", industry: "Pharmaceuticals", role: "Founder", phone: "+919876543210",
  city: "Pune", teamSize: "11-50", locale: INDIA, call: true, consent: true, ...over });

before(async () => {
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  await owner.query("drop schema if exists crm cascade; drop schema if exists crm_meta cascade;");
  await migrate(owner, { log: () => {} });
  await owner.end();

  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "EdDSA" };
  const sign = (sub: string, email: string, name: string, emailVerified = true) => new SignJWT({ email, name, emailVerified })
    .setProtectedHeader({ alg: "EdDSA", kid: "test" }).setSubject(sub)
    .setIssuer("https://auth.test").setAudience("https://auth.test").setIssuedAt().setExpirationTime("15m").sign(privateKey);
  const neonAuth = new NeonAuthClient({ baseUrl: "https://auth.test/neondb/auth", origin: "https://api.test", keys: createLocalJWKSet({ keys: [jwk] }) });
  db = new Db(new pg.Pool({ connectionString: apiUrl, max: 4 }));
  const base = { db, identities: new Identities(neonAuth), neonAuth, corsOrigins: [], maxOwnedOrgs: 3,
    lookUpWebsite: async (d: string) => { lookups.push(d); return { url: `https://${d}/`, title: "Alpha Pharma", description: "Generic medicines for clinics." }; },
    log: (m: string, f?: Json) => { if (m === "unhandled error") console.error("SERVER ERROR", f); } };
  app = createApp({ ...base, voiceSecret: SECRET, voice: { placeCall: async (c) => { calls.push(c); return { callId: `call-${calls.length}` }; } } });
  noVoice = createApp(base);
  staffApp = createApp({ ...base, staffEmails: new Set(["sam@meerkats.test"]) });
  domainStaffApp = createApp({ ...base, staffEmails: new Set(["@meerkats.test"]), voiceSecret: SECRET,
    voice: { placeCall: async (c) => { calls.push(c); return { callId: `call-${calls.length}` }; },
      engines: async () => ({ default: "openai_realtime", engines: ["openai_realtime", "claude_sarvam"] }) } });
  alice = await sign("auth-alice", "alice@alphapharma.in", "Alice Rao");
  bob = await sign("auth-bob", "bob@beta.test", "Bob");
  dee = await sign("auth-dee", "dee@gmail.com", "Dee");
  sam = await sign("auth-sam", "Sam@Meerkats.test", "Sam");
  samUnverified = await sign("auth-sam-2", "sam@meerkats.test", "Sam", false);
});
after(async () => { await db?.end(); });

let orgId: string, sessionId: string, token: string;

describe("About you", () => {
  test("a recorded call needs consent", async () => {
    const r = await call(alice, "POST", "/onboarding", about({ consent: false }));
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.json), /Agree to the recorded call/);
  });

  test("bad phone numbers, time zones and currencies are refused", async () => {
    assert.equal((await call(alice, "POST", "/onboarding", about({ phone: "98765 43210" }))).status, 400);
    assert.equal((await call(alice, "POST", "/onboarding", about({ locale: { ...INDIA, timezone: "Mars/Olympus" } }))).status, 400);
    assert.equal((await call(alice, "POST", "/onboarding", about({ locale: { ...INDIA, currency: "rupees" } }))).status, 400);
  });

  test("creates the org with the inferred settings, looks up the website and places the call", async () => {
    const r = await call(alice, "POST", "/onboarding", about());
    assert.equal(r.status, 201, JSON.stringify(r.json));
    orgId = r.json.organization.id; sessionId = r.json.onboarding.id;
    assert.equal(r.json.onboarding.status, "calling");
    assert.deepEqual(lookups, ["alphapharma.in"]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.to, "+919876543210");
    token = calls[0]!.token;

    const o = await call(alice, "GET", `/orgs/${orgId}`);
    assert.equal(o.json.organization.country, "IN");
    assert.equal(o.json.organization.default_currency, "INR");
    assert.equal(o.json.organization.timezone, "Asia/Kolkata");
    assert.deepEqual(o.json.organization.working_days, [1, 2, 3, 4, 5, 6]);
    assert.equal(o.json.organization.website, "https://alphapharma.in/");
    assert.equal(o.json.organization.team_size, "11-50");
    assert.deepEqual(o.json.organization.onboarding, { id: sessionId, status: "calling" });
    assert.equal(o.json.me.title, "Founder");
  });

  test("free email domains skip the website lookup", async () => {
    const r = await call(dee, "POST", "/onboarding", about({ company: "Dee & Co", call: false, consent: false }));
    assert.equal(r.status, 201);
    assert.equal(lookups.length, 1);
    assert.equal(r.json.onboarding.status, "review", "without a call they fill in the setup themselves");
    assert.equal(r.json.onboarding.draft.locale.currency, "INR");
  });

  test("someone in another org can't see the session", async () => {
    assert.equal((await call(bob, "GET", `/orgs/${orgId}/onboarding`)).status, 403);
  });
});

describe("the call, as the voice service", () => {
  test("needs the shared secret and the call's token", async () => {
    assert.equal((await voice(token, "GET", `/voice/onboarding/${sessionId}`, undefined, "x".repeat(40))).status, 404);
    assert.equal((await voice("wrong-token", "GET", `/voice/onboarding/${sessionId}`)).status, 404);
    assert.equal((await call(alice, "GET", `/voice/onboarding/${sessionId}`)).status, 404, "a user's session is not a call token");
  });

  test("reads who it's calling and what's known", async () => {
    const r = await voice(token, "GET", `/voice/onboarding/${sessionId}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.person.firstName, "Alice");
    assert.equal(r.json.person.role, "Founder");
    assert.equal(r.json.company.website.description, "Generic medicines for clinics.");
    assert.equal(r.json.locale.currency, "INR");
    assert.ok(r.json.sections.includes("accountTypes"));
  });

  test("answering moves the session to in_call", async () => {
    assert.equal((await voice(token, "POST", `/voice/onboarding/${sessionId}/events`, { type: "answered" })).json.status, "in_call");
  });

  test("an invalid section says what's wrong, so Tayra can fix it", async () => {
    const r = await voice(token, "PUT", `/voice/onboarding/${sessionId}/draft/briefing`, { value: { time: "7.30am" } });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /HH:MM/);
    assert.equal((await voice(token, "PUT", `/voice/onboarding/${sessionId}/draft/nonsense`, { value: 1 })).status, 404);
  });

  test("saves each answer as it goes", async () => {
    const sections: Json = {
      headquarters: { city: "Pune", region: "Maharashtra", country: "India" },
      regions: ["Maharashtra", "Goa"],
      business: { offering: "Generic medicines sold to doctors and chemists", visitLabel: "Call" },
      accountTypes: [
        { label: "Doctor", fields: [{ label: "Specialty", type: "select", options: ["GP", "Pediatrics"] }, { label: "Clinic hours", type: "text" }] },
        { label: "Chemist", fields: [{ label: "Monthly volume", type: "number" }, { label: "Clinic hours", type: "text" }] },
      ],
      visitFields: [{ label: "Samples given", type: "number" }, { label: "Next visit date", type: "date" }],
      pipeline: { enabled: true, stages: [{ name: "Introduced" }, { name: "Trial" }, { name: "Prescribing" }] },
      products: [{ name: "Amoxicillin 500", price: 120, unit: "strip" }, { name: "Paracetamol 650", price: 30 }],
      pricing: { discountLimitPct: 8 },
      team: { structure: "Ten reps, two managers", territories: ["Pune West", "Pune East"], approvals: ["discounts"] },
      dataSources: { kinds: ["spreadsheet"], detail: "An Excel sheet of doctors" },
      briefing: { time: "07:30" },
      requests: ["Sync with our distributor's billing system"],
    };
    for (const [k, v] of Object.entries(sections)) {
      const r = await voice(token, "PUT", `/voice/onboarding/${sessionId}/draft/${k}`, { value: v });
      assert.equal(r.status, 200, `${k}: ${JSON.stringify(r.json)}`);
    }
    const s = await call(alice, "GET", `/orgs/${orgId}/onboarding`);
    assert.equal(s.json.onboarding.status, "in_call");
    assert.equal(s.json.onboarding.draft.accountTypes[0].fields[0].key, "specialty");
    assert.equal(s.json.calls, true);
  });

  test("the setup can't be applied while the call is on", async () => {
    assert.equal((await call(alice, "POST", `/orgs/${orgId}/onboarding/apply`)).status, 409);
  });

  test("after the read-back, the call can report how it ended but not change the setup", async () => {
    assert.equal((await voice(token, "POST", `/voice/onboarding/${sessionId}/events`, { type: "confirmed" })).json.status, "review");
    assert.equal((await voice(token, "PUT", `/voice/onboarding/${sessionId}/draft/regions`, { value: ["Kerala"] })).status, 409);
    const end = await voice(token, "POST", `/voice/onboarding/${sessionId}/events`, {
      type: "ended", transcript: [{ role: "tayra", text: "Hi Alice" }, { role: "user", text: "Hi" }] });
    assert.equal(end.json.status, "review");
    const s = await call(alice, "GET", `/orgs/${orgId}/onboarding`);
    assert.equal(s.json.onboarding.transcript.length, 2);
    assert.ok(s.json.onboarding.call_ended_at);
  });
});

describe("review and apply", () => {
  test("Change something replaces the draft, validated", async () => {
    const s = (await call(alice, "GET", `/orgs/${orgId}/onboarding`)).json.onboarding;
    assert.equal((await call(alice, "PUT", `/orgs/${orgId}/onboarding/draft`, { ...s.draft, pricing: { discountLimitPct: 140 } })).status, 400);
    const r = await call(alice, "PUT", `/orgs/${orgId}/onboarding/draft`, { ...s.draft, pricing: { discountLimitPct: 10 } });
    assert.equal(r.status, 200);
    assert.equal(r.json.onboarding.draft.pricing.discountLimitPct, 10);
  });

  test("Apply writes the setup into the CRM", async () => {
    const r = await call(alice, "POST", `/orgs/${orgId}/onboarding/apply`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.onboarding.status, "applied");

    const o = (await call(alice, "GET", `/orgs/${orgId}`)).json;
    assert.equal(o.organization.visit_label, "Call");
    assert.deepEqual(o.organization.sales_regions, ["Maharashtra", "Goa"]);
    assert.equal(o.organization.headquarters.city, "Pune");
    assert.equal(+o.organization.discount_approval_pct, 10);
    assert.ok(o.organization.onboarded_at);
    assert.equal(o.permissions["quotes.discount"], "approve", "discounts need a manager's OK, as they said");
    assert.equal(o.permissions["email.send"], "allow", "email doesn't, as they said");

    const setup = (await call(alice, "GET", `/orgs/${orgId}/setup`)).json;
    const type = setup.fields.find((f: Json) => f.key === "account_type");
    assert.deepEqual(type.options, ["Doctor", "Chemist"]);
    assert.deepEqual(setup.fields.find((f: Json) => f.key === "specialty").account_types, ["Doctor"]);
    assert.deepEqual(setup.fields.find((f: Json) => f.key === "clinic_hours").account_types, [], "shared by every type");
    assert.ok(setup.fields.some((f: Json) => f.object_type === "visit" && f.key === "samples_given"));
    const amox = setup.products.find((p: Json) => p.name === "Amoxicillin 500");
    assert.equal(amox.sku, "AMOXICILLIN_500");
    assert.equal(+amox.prices.INR, 120);
    assert.equal(setup.context.offering, "Generic medicines sold to doctors and chemists");
    assert.deepEqual(setup.territories.map((t: Json) => t.name), ["Pune East", "Pune West"]);
    assert.equal(setup.me.briefing_time, "07:30:00");

    const stages = (await call(alice, "GET", `/orgs/${orgId}/pipelines`)).json.pipelines[0].stages.map((s: Json) => s.name);
    assert.deepEqual(stages, ["Introduced", "Trial", "Prescribing", "Won", "Lost"]);
  });

  test("once applied, the call token is dead and Apply can't run twice", async () => {
    assert.equal((await voice(token, "GET", `/voice/onboarding/${sessionId}`)).status, 404);
    assert.equal((await call(alice, "POST", `/orgs/${orgId}/onboarding/apply`)).status, 409);
    assert.equal((await call(alice, "POST", `/orgs/${orgId}/onboarding/call`)).status, 409);
  });
});

describe("when the call doesn't happen", () => {
  test("a call nobody answered ends as no_answer, and they can be called again", async () => {
    const r = await call(bob, "POST", "/onboarding", about({ company: "Beta Labs", phone: "+14155550123",
      locale: { country: "US", currency: "USD", timezone: "America/Los_Angeles", dateFormat: "MM/DD/YYYY", numberFormat: "en-US", workingDays: [1, 2, 3, 4, 5], weekStart: 7 } }));
    assert.equal(r.status, 201);
    const beta = r.json.organization.id, t = calls.at(-1)!.token;
    assert.equal((await voice(t, "POST", `/voice/onboarding/${r.json.onboarding.id}/events`, { type: "ended" })).json.status, "no_answer");
    const again = await call(bob, "POST", `/orgs/${beta}/onboarding/call`);
    assert.equal(again.json.onboarding.status, "calling");
    assert.equal(again.json.onboarding.call_attempts, 2);
    assert.notEqual(calls.at(-1)!.token, t, "each call gets a new token");
    assert.equal((await voice(t, "GET", `/voice/onboarding/${r.json.onboarding.id}`)).status, 404, "the old one stops working");
  });

  test("without a voice service, the session says calls are off", async () => {
    const r = await req(noVoice, alice, "POST", "/onboarding", about({ company: "Alpha Two" }));
    assert.equal(r.status, 201);
    assert.equal(r.json.onboarding.status, "failed");
    assert.match(r.json.onboarding.call_error, /aren't switched on/);
  });
});

describe("a call from just a number", () => {
  test("without a call, the company details are still required", async () => {
    const r = await call(dee, "POST", "/onboarding", { phone: "+919812345678", locale: INDIA, call: false });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.json), /let Tayra call you/);
  });

  test("Tayra asks the company, and Apply names the org from her answer", async () => {
    const r = await call(alice, "POST", "/onboarding", { phone: "+919812345678", locale: INDIA, call: true, consent: true });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.organization.name, "Alpha Pharma", "a stand-in name from their website until Tayra hears the real one");
    assert.equal(r.json.onboarding.profile.company, null);
    const org = r.json.organization.id, session = r.json.onboarding.id, t = calls.at(-1)!.token;

    const ctx = (await voice(t, "GET", `/voice/onboarding/${session}`)).json;
    assert.equal(ctx.company.name, null, "the stand-in isn't passed off as known");
    assert.equal(ctx.company.teamSize, null);
    assert.equal(ctx.person.role, null);

    assert.equal((await voice(t, "PUT", `/voice/onboarding/${session}/draft/company`, { value: { name: "Alpha Generics", teamSize: "a few" } })).status, 400);
    // As on a real call: the name and industry first, then the role and team size. The second save keeps the first.
    assert.equal((await voice(t, "PUT", `/voice/onboarding/${session}/draft/company`,
      { value: { name: "Alpha Generics", industry: "Pharmaceuticals" } })).status, 200);
    assert.equal((await voice(t, "PUT", `/voice/onboarding/${session}/draft/company`,
      { value: { role: "Sales head", teamSize: "2-10" } })).status, 200);
    assert.equal((await voice(t, "PUT", `/voice/onboarding/${session}/draft/regions`, { value: ["Pune", "Mumbai"] })).status, 200);
    assert.equal((await voice(t, "PUT", `/voice/onboarding/${session}/draft/regions`, { value: ["Pune"] })).status, 200);
    const mid = (await voice(t, "GET", `/voice/onboarding/${session}`)).json;
    assert.deepEqual(mid.draft.company, { name: "Alpha Generics", industry: "Pharmaceuticals", role: "Sales head", teamSize: "2-10" });
    assert.deepEqual(mid.draft.regions, ["Pune"], "a list is replaced whole");
    assert.equal((await voice(t, "POST", `/voice/onboarding/${session}/events`, { type: "confirmed" })).json.status, "review");

    const applied = await call(alice, "POST", `/orgs/${org}/onboarding/apply`);
    assert.equal(applied.status, 200, JSON.stringify(applied.json));
    const o = (await call(alice, "GET", `/orgs/${org}`)).json;
    assert.equal(o.organization.name, "Alpha Generics");
    assert.equal(o.organization.industry, "Pharmaceuticals");
    assert.equal(o.organization.team_size, "2-10");
    assert.equal(o.me.title, "Sales head");
  });
});

describe("website lookup guards", () => {
  test("only public addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPublicAddress(ip), false, ip);
    }
    assert.equal(isPublicAddress("8.8.8.8"), true);
    assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
  });

  test("company domains, not free email", () => {
    assert.equal(companyDomain("a@Acme.co.in"), "acme.co.in");
    assert.equal(companyDomain("a@gmail.com"), null);
    assert.equal(companyDomain("a@localhost"), null);
  });

  test("reads the title and description", () => {
    const m = readMeta(`<html><head><title>Acme &amp; Sons</title><meta name="description" content="We make   widgets."></head></html>`);
    assert.deepEqual(m, { title: "Acme & Sons", description: "We make widgets." });
  });
});

describe("Meerkats staff", () => {
  test("customers don't see the staff pages", async () => {
    assert.equal((await req(staffApp, alice, "GET", "/me")).json.identity.staff, false);
    assert.equal((await req(app, alice, "GET", "/me")).json.calls, true);
    assert.equal((await req(noVoice, alice, "GET", "/me")).json.calls, false, "the app skips the call screen");
    assert.equal((await req(staffApp, alice, "GET", "/staff/onboarding")).status, 404);
    assert.equal((await req(app, sam, "GET", "/staff/onboarding")).status, 404, "a server with no staff list has no staff");
    assert.equal((await req(staffApp, samUnverified, "GET", "/staff/onboarding")).status, 404, "the email must be verified");
    assert.equal((await req(staffApp, null, "GET", "/staff/onboarding")).status, 401);
  });

  test("a domain on the list makes every verified address there staff", async () => {
    assert.equal((await req(domainStaffApp, sam, "GET", "/staff/onboarding")).status, 200);
    assert.equal((await req(domainStaffApp, samUnverified, "GET", "/staff/onboarding")).status, 404);
    assert.equal((await req(domainStaffApp, alice, "GET", "/staff/onboarding")).status, 404);
    assert.equal((await req(domainStaffApp, dee, "GET", "/me")).json.identity.staff, false);
  });

  test("staff see onboarding calls across organizations, newest first", async () => {
    assert.equal((await req(staffApp, sam, "GET", "/me")).json.identity.staff, true);
    const r = await req(staffApp, sam, "GET", "/staff/onboarding");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const list: Json[] = r.json.sessions;
    const orgs = new Set(list.map((x) => x.org_id));
    assert.ok(orgs.has(orgId) && orgs.size >= 3, "every org's calls, not just one");
    const times = list.map((x) => Date.parse(x.created_at));
    assert.deepEqual(times, [...times].sort((a, b) => b - a));
    const first = list.find((x) => x.id === sessionId)!;
    assert.equal(first.email, "alice@alphapharma.in");
    assert.equal(first.status, "applied");
    assert.equal(first.turns, 2);
    assert.ok(first.sections.includes("accountTypes"));
    assert.equal(first.transcript, undefined, "the list leaves transcripts out");
  });

  test("staff open one call with its transcript and what Tayra saved", async () => {
    const r = await req(staffApp, sam, "GET", `/staff/onboarding/${sessionId}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.session.transcript.length, 2);
    assert.equal(r.json.session.draft.accountTypes[0].fields[0].key, "specialty");
    assert.equal(r.json.session.org_name, "Alpha Pharma");
    assert.equal((await req(staffApp, sam, "GET", "/staff/onboarding/00000000-0000-4000-8000-000000000000")).status, 404);
    assert.equal((await req(staffApp, sam, "GET", "/staff/onboarding/not-an-id")).status, 404);
  });
});

describe("staff pick the voice agent", () => {
  const start = { phone: "+919812345678", locale: INDIA, call: true, consent: true };

  test("staff see which agents have their keys", async () => {
    const r = await req(domainStaffApp, sam, "GET", "/staff/voice-engines");
    assert.deepEqual(r.json, { default: "openai_realtime", engines: ["openai_realtime", "claude_sarvam"] });
    assert.equal((await req(domainStaffApp, alice, "GET", "/staff/voice-engines")).status, 404);
  });

  test("a staff call uses the agent picked, and the staff page shows it", async () => {
    const r = await req(domainStaffApp, sam, "POST", "/onboarding", { ...start, engine: "claude_sarvam" });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(calls.at(-1)!.engine, "claude_sarvam");
    const org = r.json.organization.id, id = r.json.onboarding.id;
    let row = (await req(domainStaffApp, sam, "GET", `/staff/onboarding/${id}`)).json.session;
    assert.equal(row.engine, "claude_sarvam");

    // Call again with another agent: the session records the latest.
    await db.asMember("auth-sam", org, (tx) => tx.query("update crm.onboarding_sessions set status = 'no_answer'"));
    const again = await req(domainStaffApp, sam, "POST", `/orgs/${org}/onboarding/call`, { engine: "openai_realtime" });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal(calls.at(-1)!.engine, "openai_realtime");
    row = (await req(domainStaffApp, sam, "GET", "/staff/onboarding")).json.sessions.find((x: Json) => x.id === id);
    assert.equal(row.engine, "openai_realtime");

    // Deepgram's Voice Agent is one of the choices too.
    await db.asMember("auth-sam", org, (tx) => tx.query("update crm.onboarding_sessions set status = 'no_answer'"));
    const dg = await req(domainStaffApp, sam, "POST", `/orgs/${org}/onboarding/call`, { engine: "deepgram_agent" });
    assert.equal(dg.status, 200, JSON.stringify(dg.json));
    assert.equal((await req(domainStaffApp, sam, "GET", `/staff/onboarding/${id}`)).json.session.engine, "deepgram_agent");

    // No choice: the voice service's default, recorded as null.
    await db.asMember("auth-sam", org, (tx) => tx.query("update crm.onboarding_sessions set status = 'no_answer'"));
    await req(domainStaffApp, sam, "POST", `/orgs/${org}/onboarding/call`);
    assert.equal(calls.at(-1)!.engine, null);
    assert.equal((await req(domainStaffApp, sam, "GET", `/staff/onboarding/${id}`)).json.session.engine, null);
  });

  test("customers can't pick the agent", async () => {
    const r = await req(domainStaffApp, dee, "POST", "/onboarding", { ...start, engine: "claude_sarvam" });
    assert.equal(r.status, 403);
    assert.equal((await req(domainStaffApp, sam, "POST", "/onboarding", { ...start, engine: "gemini_live" })).status, 400);
  });
});
