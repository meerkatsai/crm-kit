// End-to-end tests of the CRM API against a real Neon branch, as the real login role.
//
// DESTRUCTIVE: rebuilds schema crm. Only on a throwaway branch:
//   CRM_TEST_DATABASE_URL=<owner, direct> CRM_TEST_API_DATABASE_URL=<login role granted crm_app>
//   CRM_TEST_ALLOW_RESET=1 npm test
//
// Sign-in tokens are minted locally with a test key and verified by the same code that
// checks real Neon Auth tokens, so every request goes through the real auth path.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import pg from "pg";
import { migrate } from "../../db/migrate.mjs";
import { createApp } from "../src/app.js";
import { Identities } from "../src/auth/identity.js";
import { NeonAuthClient } from "../src/auth/neon-auth.js";
import { Db } from "../src/db.js";

const ownerUrl = process.env.CRM_TEST_DATABASE_URL;
const apiUrl = process.env.CRM_TEST_API_DATABASE_URL;
if (!ownerUrl || !apiUrl || process.env.CRM_TEST_ALLOW_RESET !== "1") {
  throw new Error("Set CRM_TEST_DATABASE_URL, CRM_TEST_API_DATABASE_URL and CRM_TEST_ALLOW_RESET=1 (throwaway branch only).");
}

const AUTH_BASE = "https://auth.test/neondb/auth";
let app: ReturnType<typeof createApp>;
let db: Db;
let sign: (sub: string, email: string, name: string, emailVerified?: boolean) => Promise<string>;

type Json = Record<string, any>;
async function call(token: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; json: Json }> {
  const res = await app.request(path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = { status: res.status, json: (await res.json()) as Json };
  if (process.env.DEBUG_CALLS && out.status >= 400) console.log("DEBUG", method, path, out.status, JSON.stringify(out.json));
  return out;
}

// People
let alice: string, bob: string, carol: string, mallory: string;
let alpha: string, beta: string;

before(async () => {
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  await owner.query("drop schema if exists crm cascade; drop schema if exists crm_meta cascade;");
  await migrate(owner, { log: () => {} });
  await owner.end();

  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "EdDSA" };
  sign = (sub, email, name, emailVerified = true) => new SignJWT({ email, name, emailVerified })
    .setProtectedHeader({ alg: "EdDSA", kid: "test" }).setSubject(sub)
    .setIssuer("https://auth.test").setAudience("https://auth.test").setIssuedAt().setExpirationTime("15m").sign(privateKey);

  const neonAuth = new NeonAuthClient({ baseUrl: AUTH_BASE, origin: "https://api.test", keys: createLocalJWKSet({ keys: [jwk] }) });
  db = new Db(new pg.Pool({ connectionString: apiUrl, max: 4 }));
  app = createApp({ db, identities: new Identities(neonAuth), neonAuth, corsOrigins: [], maxOwnedOrgs: 2,
    log: (m, f) => { if (m === "unhandled error") console.error("SERVER ERROR", f); } });

  alice = await sign("auth-alice", "alice@alpha.test", "Alice");
  bob = await sign("auth-bob", "bob@beta.test", "Bob");
  carol = await sign("auth-carol", "carol@alpha.test", "Carol");
  mallory = await sign("auth-mallory", "mallory@evil.test", "Mallory");
});

after(async () => { await db?.end(); });

describe("safety", () => {
  test("the API's login role passes the startup check", async () => {
    await db.assertSafeRole();
  });

  test("the owner role is refused at startup", async () => {
    const ownerDb = new Db(new pg.Pool({ connectionString: ownerUrl, max: 1 }));
    await assert.rejects(ownerDb.assertSafeRole(), /bypasses row-level security/);
    await ownerDb.end();
  });

  test("no token, a bad token, or a token signed by someone else gets 401", async () => {
    assert.equal((await call(null, "GET", "/me")).status, 401);
    assert.equal((await call("not-a-token", "GET", "/me")).status, 401);
    const { privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
    const forged = await new SignJWT({ email: "alice@alpha.test" }).setProtectedHeader({ alg: "EdDSA", kid: "test" })
      .setSubject("auth-alice").setIssuer("https://auth.test").setAudience("https://auth.test").setExpirationTime("15m").sign(privateKey);
    assert.equal((await call(forged, "GET", "/me")).status, 401);
  });
});

describe("self-serve organizations", () => {
  test("a new sign-up has no organizations, then creates one and owns it", async () => {
    assert.deepEqual((await call(alice, "GET", "/me")).json.organizations, []);
    const created = await call(alice, "POST", "/orgs", { name: "Alpha Industries" });
    assert.equal(created.status, 201);
    alpha = created.json.organization.id;
    const me = await call(alice, "GET", "/me");
    assert.deepEqual(me.json.organizations.map((o: Json) => [o.id, o.role]), [[alpha, "owner"]]);

    const b = await call(bob, "POST", "/orgs", { name: "Beta Corp" });
    assert.equal(b.status, 201);
    beta = b.json.organization.id;
  });

  test("one person can own at most MAX_OWNED_ORGS organizations", async () => {
    assert.equal((await call(mallory, "POST", "/orgs", { name: "M1" })).status, 201);
    assert.equal((await call(mallory, "POST", "/orgs", { name: "M2" })).status, 201);
    const third = await call(mallory, "POST", "/orgs", { name: "M3" });
    assert.equal(third.status, 403);
  });

  test("the org endpoint returns the caller's role and permissions", async () => {
    const r = await call(alice, "GET", `/orgs/${alpha}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.organization.name, "Alpha Industries");
    assert.equal(r.json.role, "owner");
    assert.equal(r.json.permissions["admin.team"], "allow");
    assert.equal(r.json.permissions["email.send"], "approve");
  });
});

describe("isolation between organizations", () => {
  const ids: Json = {};

  before(async () => {
    const pipes = await call(alice, "GET", `/orgs/${alpha}/pipelines`);
    ids.pipeline = pipes.json.pipelines[0].id;
    ids.stage1 = pipes.json.pipelines[0].stages[0].id;
    ids.proposal = pipes.json.pipelines[0].stages.find((s: Json) => s.name === "Proposal").id;
    ids.company = (await call(alice, "POST", `/orgs/${alpha}/companies`, { name: "Kaveri Foods", classification: "customer" })).json.company.id;
    ids.site = (await call(alice, "POST", `/orgs/${alpha}/sites`, { company_id: ids.company, name: "Hoskote plant", site_type: "plant" })).json.site.id;
    ids.contact = (await call(alice, "POST", `/orgs/${alpha}/contacts`, { company_id: ids.company, first_name: "Anita", last_name: "Rao", email: "anita@kaveri.test" })).json.contact.id;
    const deal = await call(alice, "POST", `/orgs/${alpha}/deals`, { name: "Palletizing line", pipeline_id: ids.pipeline, stage_id: ids.stage1, company_id: ids.company, currency: "INR" });
    assert.equal(deal.status, 201, JSON.stringify(deal.json));
    ids.deal = deal.json.deal.id;
    ids.task = (await call(alice, "POST", `/orgs/${alpha}/tasks`, { task_title: "Send ROI case", deal_id: ids.deal })).json.task.id;
    ids.note = (await call(alice, "POST", `/orgs/${alpha}/notes`, { note_text: "CFO wants payback under 18 months", deal_id: ids.deal })).json.note.id;
    ids.visit = (await call(alice, "POST", `/orgs/${alpha}/visits`, { company_id: ids.company, site_id: ids.site, objective: "Walk the line" })).json.visit.id;
  });

  test("records are created in the caller's org and owned by them", async () => {
    const r = await call(alice, "GET", `/orgs/${alpha}/deals/${ids.deal}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.deal.org_id, alpha);
    const me = await call(alice, "GET", `/orgs/${alpha}`);
    assert.equal(r.json.deal.owner_user_id, me.json.me.id);
    const acts = await call(alice, "GET", `/orgs/${alpha}/activities?deal_id=${ids.deal}`);
    assert.ok(acts.json.activities.some((a: Json) => a.activity_type === "deal_created"));
  });

  test("a non-member can't open another org at all", async () => {
    for (const path of ["", "/companies", "/deals", "/members", "/pipelines", `/deals/${ids.deal}`]) {
      const r = await call(bob, "GET", `/orgs/${alpha}${path}`);
      assert.equal(r.status, 403, `${path}: ${JSON.stringify(r.json)}`);
    }
    assert.equal((await call(bob, "PATCH", `/orgs/${alpha}/deals/${ids.deal}`, { name: "pwned" })).status, 403);
    assert.equal((await call(bob, "DELETE", `/orgs/${alpha}/companies/${ids.company}`)).status, 403);
  });

  test("another org's ids are invisible through your own org", async () => {
    for (const [path, id] of [["companies", ids.company], ["contacts", ids.contact], ["deals", ids.deal], ["sites", ids.site],
      ["tasks", ids.task], ["notes", ids.note], ["visits", ids.visit]] as const) {
      assert.equal((await call(bob, "GET", `/orgs/${beta}/${path}/${id}`)).status, 404, path);
      assert.equal((await call(bob, "PATCH", `/orgs/${beta}/${path}/${id}`, path === "notes" ? { note_text: "x" } : path === "tasks" ? { task_title: "x" } : path === "visits" ? { objective: "x" } : path === "contacts" ? { title: "x" } : { name: "x" })).status, 404, path);
      assert.equal((await call(bob, "DELETE", `/orgs/${beta}/${path}/${id}`)).status, 404, path);
    }
    const lists = await Promise.all(["companies", "contacts", "deals", "tasks", "notes", "visits", "sites"].map((p) => call(bob, "GET", `/orgs/${beta}/${p}`)));
    for (const l of lists) assert.equal(Object.values(l.json)[0].length, 0);
    const acts = await call(bob, "GET", `/orgs/${beta}/activities?deal_id=${ids.deal}`);
    assert.deepEqual(acts.json.activities, []);
  });

  test("you can't attach your records to another org's records", async () => {
    const pipes = await call(bob, "GET", `/orgs/${beta}/pipelines`);
    const p = pipes.json.pipelines[0];
    const deal = await call(bob, "POST", `/orgs/${beta}/deals`, { name: "Steal", pipeline_id: p.id, stage_id: p.stages[0].id, company_id: ids.company });
    assert.equal(deal.status, 400, JSON.stringify(deal.json));
    const task = await call(bob, "POST", `/orgs/${beta}/tasks`, { task_title: "x", deal_id: ids.deal });
    assert.equal(task.status, 400);
    const crossPipeline = await call(bob, "POST", `/orgs/${beta}/deals`, { name: "x", pipeline_id: ids.pipeline, stage_id: ids.stage1 });
    assert.equal(crossPipeline.status, 400);
  });

  test("org_id can't be set or changed through the API", async () => {
    const r = await call(bob, "POST", `/orgs/${beta}/companies`, { name: "x", org_id: alpha });
    assert.equal(r.status, 400);
    const p = await call(alice, "PATCH", `/orgs/${alpha}/companies/${ids.company}`, { org_id: beta });
    assert.equal(p.status, 400);
  });

  test("archived records leave lists but can be listed on request", async () => {
    const c = (await call(alice, "POST", `/orgs/${alpha}/companies`, { name: "Old account" })).json.company.id;
    assert.equal((await call(alice, "DELETE", `/orgs/${alpha}/companies/${c}`)).status, 200);
    const active = (await call(alice, "GET", `/orgs/${alpha}/companies`)).json.companies.map((x: Json) => x.id);
    const all = (await call(alice, "GET", `/orgs/${alpha}/companies?include_archived=true`)).json.companies.map((x: Json) => x.id);
    assert.ok(!active.includes(c) && all.includes(c));
  });

  test("stage gates are enforced and explained", async () => {
    const r = await call(alice, "POST", `/orgs/${alpha}/deals/${ids.deal}/stage`, { stageId: ids.proposal });
    assert.equal(r.status, 422, JSON.stringify(r.json));
    assert.ok(JSON.stringify(r.json.details).length > 2);
  });

  test("bad input is refused with field errors", async () => {
    const r = await call(alice, "POST", `/orgs/${alpha}/companies`, { domain: "x.test" });
    assert.equal(r.status, 400);
    assert.equal(r.json.details[0].field, "name");
    assert.equal((await call(alice, "POST", `/orgs/${alpha}/companies`, { name: "x", favourite_colour: "red" })).status, 400);
    assert.equal((await call(alice, "GET", `/orgs/not-a-uuid/companies`)).status, 404);
    assert.equal((await call(alice, "GET", `/orgs/${alpha}/companies?owner_user_id=nope`)).status, 400);
    assert.equal((await call(alice, "POST", `/orgs/${alpha}/tasks`, { task_title: "orphan" })).status, 400);
  });

  test("a record can be created with an id the client chose, but never on top of another org's", async () => {
    const mine = crypto.randomUUID();
    const r = await call(alice, "POST", `/orgs/${alpha}/companies`, { id: mine, name: "Client-id Co" });
    assert.equal(r.status, 201);
    assert.equal(r.json.company.id, mine);
    // Bob reuses Alice's id in his own org: refused, and Alice's row is untouched.
    const clash = await call(bob, "POST", `/orgs/${beta}/companies`, { id: ids.company, name: "Hijack" });
    assert.equal(clash.status, 409);
    assert.equal((await call(alice, "GET", `/orgs/${alpha}/companies/${ids.company}`)).json.company.name, "Kaveri Foods");
    assert.equal((await call(alice, "POST", `/orgs/${alpha}/companies`, { id: "not-a-uuid", name: "x" })).status, 400);
    // An id can't be changed afterwards.
    assert.equal((await call(alice, "PATCH", `/orgs/${alpha}/companies/${mine}`, { id: crypto.randomUUID() })).status, 400);
  });

  test("the buying committee is saved per deal and feeds the stage gates", async () => {
    const put = await call(alice, "PUT", `/orgs/${alpha}/deals/${ids.deal}/contacts/${ids.contact}`, { role_key: "champion", influence: "high", stance: "supporter" });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    const again = await call(alice, "PUT", `/orgs/${alpha}/deals/${ids.deal}/contacts/${ids.contact}`, { role_key: "economic_buyer" });
    assert.equal(again.json.deal_contact.role_key, "economic_buyer");
    assert.equal(again.json.deal_contact.stance, "supporter");
    const list = await call(alice, "GET", `/orgs/${alpha}/deal-contacts?deal_id=${ids.deal}`);
    assert.equal(list.json.deal_contacts.length, 1);
    // Proposal now only lacks the deal's value and close date, not the economic buyer.
    const gate = await call(alice, "POST", `/orgs/${alpha}/deals/${ids.deal}/stage`, { stageId: ids.proposal });
    assert.equal(gate.status, 422);
    assert.ok(!JSON.stringify(gate.json.details).includes("economic_buyer"), JSON.stringify(gate.json.details));
  });

  test("another org can't see or join a deal's buying committee", async () => {
    assert.deepEqual((await call(bob, "GET", `/orgs/${beta}/deal-contacts`)).json.deal_contacts, []);
    assert.equal((await call(bob, "PUT", `/orgs/${alpha}/deals/${ids.deal}/contacts/${ids.contact}`, { role_key: "blocker" })).status, 403);
    const bobContact = (await call(bob, "POST", `/orgs/${beta}/contacts`, { first_name: "Bob's", last_name: "Contact" })).json.contact.id;
    assert.equal((await call(bob, "PUT", `/orgs/${beta}/deals/${ids.deal}/contacts/${bobContact}`, { role_key: "champion" })).status, 400);
    assert.equal((await call(bob, "DELETE", `/orgs/${beta}/deals/${ids.deal}/contacts/${ids.contact}`)).status, 404);
    assert.equal((await call(alice, "GET", `/orgs/${alpha}/deal-contacts?deal_id=${ids.deal}`)).json.deal_contacts.length, 1);
  });

  test("quotes belong to a deal in the same org", async () => {
    const q = await call(alice, "POST", `/orgs/${alpha}/quotes`, { deal_id: ids.deal, version: 1, status: "sent", currency: "INR" });
    assert.equal(q.status, 201, JSON.stringify(q.json));
    assert.equal(q.json.quote.created_by, (await call(alice, "GET", `/orgs/${alpha}`)).json.me.id);
    assert.equal((await call(alice, "POST", `/orgs/${alpha}/quotes`, { deal_id: ids.deal, version: 1, status: "draft", currency: "INR" })).status, 409);
    assert.equal((await call(bob, "POST", `/orgs/${beta}/quotes`, { deal_id: ids.deal, version: 2, status: "sent", currency: "INR" })).status, 400);
    assert.deepEqual((await call(bob, "GET", `/orgs/${beta}/quotes`)).json.quotes, []);
    assert.equal((await call(bob, "PATCH", `/orgs/${beta}/quotes/${q.json.quote.id}`, { status: "accepted" })).status, 404);
  });

  describe("invitations and roles inside an org", () => {
    let token: string;

    test("only people allowed to manage the team can invite", async () => {
      const r = await call(alice, "POST", `/orgs/${alpha}/invitations`, { email: "carol@alpha.test", role: "member" });
      assert.equal(r.status, 201);
      token = r.json.token;
      assert.ok(token.length >= 40);
    });

    test("an invitation only works for the invited email, once", async () => {
      assert.equal((await call(mallory, "POST", "/invitations/accept", { token })).status, 403);
      // Someone who signed up with Carol's address but never proved they own it can't take her place.
      const fakeCarol = await sign("auth-fake-carol", "carol@alpha.test", "Carol", false);
      const fake = await call(fakeCarol, "POST", "/invitations/accept", { token });
      assert.equal(fake.status, 403);
      assert.match(fake.json.error, /Verify your email/);
      const ok = await call(carol, "POST", "/invitations/accept", { token });
      assert.equal(ok.status, 200);
      assert.equal(ok.json.organizationId, alpha);
      assert.equal((await call(carol, "POST", "/invitations/accept", { token })).status, 404);
      assert.equal((await call(mallory, "POST", "/invitations/accept", { token: "x".repeat(43) })).status, 404);
    });

    test("a rep sees their own deals, not the owner's; the owner sees both", async () => {
      const own = await call(carol, "POST", `/orgs/${alpha}/deals`, { name: "Carol's deal", pipeline_id: ids.pipeline, stage_id: ids.stage1 });
      assert.equal(own.status, 201, JSON.stringify(own.json));
      const carolDeals = (await call(carol, "GET", `/orgs/${alpha}/deals`)).json.deals.map((d: Json) => d.name);
      assert.deepEqual(carolDeals, ["Carol's deal"]);
      assert.equal((await call(carol, "GET", `/orgs/${alpha}/deals/${ids.deal}`)).status, 404);
      const aliceDeals = (await call(alice, "GET", `/orgs/${alpha}/deals`)).json.deals.map((d: Json) => d.name).sort();
      assert.deepEqual(aliceDeals, ["Carol's deal", "Palletizing line"]);
    });

    test("a rep can't hand a deal to someone they can't see, or invite people", async () => {
      const me = await call(alice, "GET", `/orgs/${alpha}`);
      const carolsDeal = (await call(carol, "GET", `/orgs/${alpha}/deals`)).json.deals[0].id;
      const r = await call(carol, "PATCH", `/orgs/${alpha}/deals/${carolsDeal}`, { owner_user_id: me.json.me.id });
      assert.equal(r.status, 403);
      const inv = await call(carol, "POST", `/orgs/${alpha}/invitations`, { email: "x@alpha.test" });
      assert.equal(inv.status, 403);
      assert.equal(inv.json.details.permission, "admin.team");
    });

    test("Carol belongs to Alpha only", async () => {
      const me = await call(carol, "GET", "/me");
      assert.deepEqual(me.json.organizations.map((o: Json) => [o.id, o.role]), [[alpha, "member"]]);
      assert.equal((await call(carol, "GET", `/orgs/${beta}/deals`)).status, 403);
    });
  });
});
