// Tenant isolation tests for the CRM schema.
//
// DESTRUCTIVE: drops and rebuilds schemas crm and crm_meta on the target database.
// Point it only at a throwaway Neon branch, never at a database with real data:
//
//   CRM_TEST_DATABASE_URL=<owner, direct host> CRM_TEST_ALLOW_RESET=1 npm run test:db
//
// It builds the schema with the demo seed (org A, "Acme CRM Demo"), adds a full fixture to
// org A and to a second org B, then checks two kinds of thing:
//   * structure, read from the catalog, so a table added later without org_id, forced RLS
//     or org-scoped foreign keys fails here;
//   * behaviour, as role crm_app (what the API uses): what each org can read and write.

import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
import { migrate } from "../migrate.mjs";

const url = process.env.CRM_TEST_DATABASE_URL;
if (!url || process.env.CRM_TEST_ALLOW_RESET !== "1") {
  throw new Error("Set CRM_TEST_DATABASE_URL (a throwaway branch) and CRM_TEST_ALLOW_RESET=1. These tests drop schema crm.");
}

const ORG_A = "a0000000-0000-0000-0000-000000000001"; // created by the demo seed
const ORG_B = "b1000000-0000-0000-0000-000000000002";
/** Tables with no tenant: catalogs every org reads. */
const GLOBAL = new Set(["permissions", "notification_types", "fx_rates"]);
/** Tables with per-record visibility on top of the org boundary. */
const RESTRICTIVE = new Set(["deals", "contacts", "companies", "memories"]);
/** Unique constraints allowed without org_id: globally unique by construction. */
const UNIQUE_ALLOWED = new Set(["api_tokens.api_tokens_token_hash_key"]);
/** SECURITY DEFINER functions, reviewed: they act before an org is chosen (0004). */
// Sign-up, the voice service's one-call lookup, and Meerkats staff reading onboarding calls.
const DEFINER_ALLOWED = new Set(["memberships_for", "provision_org", "accept_invitation", "onboarding_call_context",
  "staff_onboarding_session", "staff_onboarding_sessions"]);

let owner;
let A, B;           // fixture ids per org
let tenantTables;   // every crm table except GLOBAL and organizations

const q = async (c, sql, params) => (await c.query(sql, params)).rows;

/** Runs fn as crm_app with the given request context, then rolls everything back. */
async function asApp(org, user, fn) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("begin");
    await c.query("set local role crm_app");
    if (org) await c.query("select crm.set_request_context($1, $2)", [org, user ?? null]);
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => {});
    await c.end();
  }
}

/** Runs one statement inside a savepoint; returns { rowCount } or { code, message }. */
async function attempt(c, sql, params) {
  await c.query("savepoint s");
  try {
    const r = await c.query(sql, params);
    await c.query("release savepoint s");
    return { rowCount: r.rowCount };
  } catch (e) {
    await c.query("rollback to savepoint s");
    return { code: e.code, message: e.message };
  }
}

before(async () => {
  owner = new pg.Client({ connectionString: url });
  await owner.connect();
  await owner.query("drop schema if exists crm cascade; drop schema if exists crm_meta cascade;");
  await migrate(owner, { demoSeed: true, log: () => {} });
  await owner.query("begin");
  await owner.query(readFileSync(new URL("./fixture.sql", import.meta.url), "utf8"));
  A = (await q(owner, "select pg_temp.make_org($1, 'a') as ids", [ORG_A]))[0].ids;
  B = (await q(owner, "select pg_temp.make_org($1, 'b') as ids", [ORG_B]))[0].ids;
  await owner.query("commit");
  tenantTables = (await q(owner, `select relname from pg_class where relnamespace = 'crm'::regnamespace and relkind = 'r'
      and relname <> 'organizations' and relname <> all($1) order by 1`, [[...GLOBAL]])).map((r) => r.relname);
});

after(async () => { await owner?.end(); });

// ---------------------------------------------------------------------------
describe("structure", () => {
  test("every tenant table has org_id NOT NULL with forced RLS and an org_id policy on reads and writes", async () => {
    const rows = await q(owner, `
      select c.relname, c.relrowsecurity rls, c.relforcerowsecurity force,
             (select a.attnotnull from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped) org_not_null,
             exists (select 1 from pg_policies p where p.schemaname = 'crm' and p.tablename = c.relname and p.permissive = 'PERMISSIVE'
                     and p.cmd = 'ALL' and p.qual ~ '^\\(org_id = \\( SELECT (crm\\.)?current_org\\(\\) AS current_org\\)\\)$'
                     and p.with_check = p.qual) tenant_policy,
             (select count(*) from pg_policies p where p.schemaname = 'crm' and p.tablename = c.relname and p.permissive = 'PERMISSIVE') permissive_count
      from pg_class c where c.relnamespace = 'crm'::regnamespace and c.relkind = 'r' and c.relname = any($1)`, [tenantTables]);
    assert.ok(rows.length >= 60, `expected the full schema, found ${rows.length} tenant tables`);
    const bad = rows.filter((r) => !(r.rls && r.force && r.org_not_null && r.tenant_policy && Number(r.permissive_count) === 1));
    assert.deepEqual(bad.map((r) => r.relname), [], "tables missing isolation: " + JSON.stringify(bad));
  });

  test("organizations: forced RLS, readable only as the current org", async () => {
    const [r] = await q(owner, `select relrowsecurity, relforcerowsecurity from pg_class where oid = 'crm.organizations'::regclass`);
    assert.ok(r.relrowsecurity && r.relforcerowsecurity);
  });

  test("the only tables without a tenant are the global catalogs, and crm_app can only read them", async () => {
    const rows = await q(owner, `select relname from pg_class c where relnamespace = 'crm'::regnamespace and relkind = 'r'
      and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id') and relname <> 'organizations' order by 1`);
    assert.deepEqual(rows.map((r) => r.relname), [...GLOBAL].sort());
    for (const t of GLOBAL) {
      const [p] = await q(owner, `select has_table_privilege('crm_app', $1, 'SELECT') s,
        has_table_privilege('crm_app', $1, 'INSERT') or has_table_privilege('crm_app', $1, 'UPDATE') or has_table_privilege('crm_app', $1, 'DELETE') w`, [`crm.${t}`]);
      assert.ok(p.s && !p.w, `${t}: crm_app must have read-only access`);
    }
  });

  test("every foreign key between tenant tables includes org_id on both sides", async () => {
    const rows = await q(owner, `
      select con.conrelid::regclass::text child, con.conname, pg_get_constraintdef(con.oid) def
      from pg_constraint con
      where con.contype = 'f' and con.connamespace = 'crm'::regnamespace
        and con.confrelid <> 'crm.organizations'::regclass
        and exists (select 1 from pg_attribute a where a.attrelid = con.conrelid and a.attname = 'org_id')
        and exists (select 1 from pg_attribute a where a.attrelid = con.confrelid and a.attname = 'org_id')
        and not (
          (select attnum from pg_attribute where attrelid = con.conrelid and attname = 'org_id') = any(con.conkey)
          and (select attnum from pg_attribute where attrelid = con.confrelid and attname = 'org_id') = any(con.confkey))`);
    assert.deepEqual(rows, []);
  });

  test("unique constraints on tenant tables are per org (or scoped through an org-scoped key)", async () => {
    const rows = await q(owner, `
      select c.relname || '.' || k.conname as name
      from pg_constraint k join pg_class c on c.oid = k.conrelid
      where k.connamespace = 'crm'::regnamespace and k.contype = 'u' and c.relname = any($1)
        and not exists (select 1 from pg_attribute a where a.attrelid = k.conrelid and a.attnum = any(k.conkey) and a.attname = 'org_id')
        -- scoped by a column that is itself an org-scoped reference to a tenant row
        and not exists (select 1 from pg_constraint f where f.conrelid = k.conrelid and f.contype = 'f'
                        and f.conkey[2] = any(k.conkey) and array_length(f.conkey, 1) = 2)`, [tenantTables]);
    const bad = rows.map((r) => r.name).filter((n) => !UNIQUE_ALLOWED.has(n));
    assert.deepEqual(bad, []);
  });

  test("views run with the caller's rights", async () => {
    const rows = await q(owner, `select relname from pg_class where relnamespace = 'crm'::regnamespace and relkind = 'v'
      and not coalesce('security_invoker=true' = any(reloptions), false)`);
    assert.deepEqual(rows, []);
  });

  test("functions pin search_path; only the reviewed sign-up functions run as definer, for crm_app only", async () => {
    const unpinned = await q(owner, `select proname from pg_proc where pronamespace = 'crm'::regnamespace and prokind = 'f'
      and (proconfig is null or not exists (select 1 from unnest(proconfig) c where c like 'search_path=%'))`);
    assert.deepEqual(unpinned, []);
    const definers = await q(owner, `select proname, has_function_privilege('public', oid, 'EXECUTE') public_exec,
        has_function_privilege('crm_app', oid, 'EXECUTE') app_exec
      from pg_proc where pronamespace = 'crm'::regnamespace and prosecdef order by proname`);
    assert.deepEqual(definers.map((d) => d.proname), [...DEFINER_ALLOWED].sort());
    for (const d of definers) assert.ok(!d.public_exec && d.app_exec, `${d.proname}: must be executable by crm_app only`);
  });

  test("crm_app cannot log in, bypass RLS or own anything", async () => {
    const [r] = await q(owner, `select rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb,
      (select count(*) from pg_class where relowner = 'crm_app'::regrole) owned from pg_roles where rolname = 'crm_app'`);
    assert.deepEqual(r, { rolcanlogin: false, rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, owned: "0" });
  });

  test("crm_app has no access to any table outside schema crm (meeting app, Neon Auth)", async () => {
    const rows = await q(owner, `select n.nspname || '.' || c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'v', 'm', 'p') and n.nspname not in ('crm', 'pg_catalog', 'information_schema') and n.nspname not like 'pg_%'
        and (has_table_privilege('crm_app', c.oid, 'SELECT') or has_table_privilege('crm_app', c.oid, 'INSERT')
             or has_table_privilege('crm_app', c.oid, 'UPDATE') or has_table_privilege('crm_app', c.oid, 'DELETE'))`);
    assert.deepEqual(rows.map((r) => r.t), []);
  });
});

// ---------------------------------------------------------------------------
describe("behaviour as crm_app", () => {
  test("no request context: every tenant table and organizations return zero rows", async () => {
    await asApp(null, null, async (c) => {
      for (const t of [...tenantTables, "organizations"]) {
        const [r] = await q(c, `select count(*)::int n from crm.${t}`);
        assert.equal(r.n, 0, `${t} leaked rows with no org set`);
      }
    });
  });

  test("set_request_context requires an org", async () => {
    await asApp(null, null, async (c) => {
      const r = await attempt(c, "select crm.set_request_context(null, null)");
      assert.equal(r.code, "22004");
    });
  });

  for (const [name, org, idsOf] of [["A", ORG_A, () => A], ["B", ORG_B, () => B]]) {
    test(`org ${name} sees exactly its own rows in every tenant table`, async () => {
      const ids = idsOf();
      const expected = {};
      for (const t of tenantTables) {
        expected[t] = (await q(owner, `select count(*)::int n from crm.${t} where org_id = $1`, [org]))[0].n;
      }
      await asApp(org, ids.mgr, async (c) => {
        let populated = 0;
        for (const t of tenantTables) {
          const [r] = await q(c, `select count(*)::int n, count(*) filter (where org_id <> $1)::int foreign from crm.${t}`, [org]);
          assert.equal(r.foreign, 0, `${t}: rows from another org visible`);
          if (RESTRICTIVE.has(t)) assert.ok(r.n <= expected[t], `${t}: more rows than the org has`);
          else assert.equal(r.n, expected[t], `${t}: org cannot see all of its own rows`);
          if (expected[t] > 0) populated++;
        }
        assert.ok(populated >= 30, `fixture should populate most tables, populated ${populated}`);
        const orgs = await q(c, "select id from crm.organizations");
        assert.deepEqual(orgs.map((o) => o.id), [org]);
      });
    });
  }

  test("org B cannot update or delete org A rows in any table", async () => {
    await asApp(ORG_B, B.mgr, async (c) => {
      for (const t of tenantTables) {
        if (t === "audit_log") continue; // crm_app cannot update or delete it at all
        const u = await attempt(c, `update crm.${t} set org_id = org_id where org_id = $1`, [ORG_A]);
        assert.equal(u.rowCount, 0, `${t}: update reached org A (${JSON.stringify(u)})`);
        const d = await attempt(c, `delete from crm.${t} where org_id = $1`, [ORG_A]);
        assert.equal(d.rowCount, 0, `${t}: delete reached org A (${JSON.stringify(d)})`);
      }
    });
  });

  test("org B cannot move its rows into org A", async () => {
    await asApp(ORG_B, B.mgr, async (c) => {
      let checked = 0;
      for (const t of tenantTables) {
        if (t === "audit_log") continue;
        const [{ n }] = await q(c, `select count(*)::int n from crm.${t}`);
        if (n === 0) continue;
        const r = await attempt(c, `update crm.${t} set org_id = $1`, [ORG_A]);
        assert.equal(r.code, "42501", `${t}: moving rows to org A must be refused by RLS, got ${JSON.stringify(r)}`);
        checked++;
      }
      assert.ok(checked >= 30, `checked ${checked} tables`);
    });
  });

  test("org B cannot insert rows for org A", async () => {
    await asApp(ORG_B, B.mgr, async (c) => {
      for (const [sql, params] of [
        ["insert into crm.companies (org_id, name, owner_user_id) values ($1, 'x', $2)", [ORG_A, B.mgr]],
        ["insert into crm.tasks (org_id, task_title) values ($1, 'x')", [ORG_A]],
        ["insert into crm.users (org_id, name, email) values ($1, 'x', 'x@x.test')", [ORG_A]],
      ]) {
        const r = await attempt(c, sql, params);
        assert.equal(r.code, "42501", `${sql}: ${JSON.stringify(r)}`);
      }
      // Without org_id the row lands in the request's org.
      const [row] = await q(c, "insert into crm.tasks (task_title, deal_id) values ('mine', $1) returning org_id", [B.deal1]);
      assert.equal(row.org_id, ORG_B);
    });
  });

  test("org B cannot reference org A rows, even when it knows their ids", async () => {
    await asApp(ORG_B, B.rep1, async (c) => {
      const cases = [
        ["insert into crm.deals (name, pipeline_id, stage_id, company_id, owner_user_id) values ('x', $1, $2, $3, $4)", [B.pipeline, B.stage, A.company, B.rep1]],
        ["insert into crm.tasks (task_title, deal_id) values ('x', $1)", [A.deal1]],
        ["insert into crm.quote_lines (quote_id, description, list_price, unit_price) values ($1, 'x', 1, 1)", [A.quote]],
        ["update crm.deals set owner_user_id = $1 where id = $2", [A.rep1, B.deal1]],
      ];
      for (const [sql, params] of cases) {
        const r = await attempt(c, sql, params);
        assert.ok(r.code === "23503" || r.code === "42501", `${sql}: expected refusal, got ${JSON.stringify(r)}`);
      }
    });
  });

  test("cross-org references are impossible even for a role that bypasses RLS", async () => {
    const fks = await q(owner, `
      select con.conname, child.relname child, parent.relname parent, a.attname col
      from pg_constraint con join pg_class child on child.oid = con.conrelid join pg_class parent on parent.oid = con.confrelid
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[2]
      where con.contype = 'f' and con.connamespace = 'crm'::regnamespace and array_length(con.conkey, 1) = 2
        and (select attname from pg_attribute where attrelid = con.conrelid and attnum = con.conkey[1]) = 'org_id'
        and (select attname from pg_attribute where attrelid = con.confrelid and attnum = con.confkey[2]) = 'id'`);
    let checked = 0;
    const uniqueBlocked = []; // could not be exercised: every attempt hit a unique key first
    await owner.query("begin");
    try {
      for (const fk of fks) {
        const parentsA = await q(owner, `select id from crm.${fk.parent} where org_id = $1 limit 25`, [ORG_A]);
        const [childB] = await q(owner, `select ctid::text from crm.${fk.child} where org_id = $1 limit 1`, [ORG_B]);
        if (!parentsA.length || !childB) continue;
        await owner.query("savepoint s");
        await owner.query(`alter table crm.${fk.child} disable trigger user`); // business-rule triggers would fire first
        const move = `update crm.${fk.child} set ${fk.col} = $1 where ctid = $2::tid`;
        // A unique key can collide with an org A row before the foreign key is checked
        // (role_permissions, pipeline_stages): try other org A targets, then clear org A's rows.
        let r;
        for (const p of parentsA) {
          r = await attempt(owner, move, [p.id, childB.ctid]);
          if (r.code !== "23505") break;
        }
        if (r.code === "23505" && fk.child !== fk.parent) {
          const del = await attempt(owner, `delete from crm.${fk.child} where org_id = $1`, [ORG_A]);
          if (!del.code) r = await attempt(owner, move, [parentsA[0].id, childB.ctid]);
        }
        await owner.query("rollback to savepoint s");
        if (r.code === "23505") { uniqueBlocked.push(`${fk.child}.${fk.col}`); continue; }
        assert.equal(r.code, "23503", `${fk.child}.${fk.col} -> ${fk.parent}: ${JSON.stringify(r)}`);
        checked++;
      }
    } finally {
      await owner.query("rollback");
    }
    assert.ok(checked >= 25, `checked ${checked} foreign keys`);
    assert.ok(uniqueBlocked.length <= 2, `too many foreign keys left unexercised: ${uniqueBlocked}`);
    console.log(`cross-org foreign keys refused: ${checked}; blocked by unique keys first: ${uniqueBlocked.join(", ") || "none"}`);
  });

  test("per-record visibility: reps see their own deals, managers see all, no user sees none", async () => {
    const deals = (org, user) => asApp(org, user, async (c) => (await q(c, "select id from crm.deals order by name")).map((r) => r.id));
    assert.deepEqual(await deals(ORG_B, B.rep1), [B.deal1]);
    assert.deepEqual(await deals(ORG_B, B.rep2), [B.deal2]);
    assert.deepEqual((await deals(ORG_B, B.mgr)).sort(), [B.deal1, B.deal2].sort());
    assert.deepEqual(await deals(ORG_B, null), []);
    // A user from org A in org B's context sees nothing.
    assert.deepEqual(await deals(ORG_B, A.mgr), []);
  });

  test("private memories stay with their owner; business memories are shared", async () => {
    const mems = (user) => asApp(ORG_B, user, async (c) => (await q(c, "select scope from crm.memories order by scope")).map((r) => r.scope));
    assert.deepEqual(await mems(B.rep2), ["business", "private"]);
    assert.deepEqual(await mems(B.rep1), ["business"]);
  });

  test("the same email can exist in two orgs", async () => {
    const rows = await q(owner, "select org_id from crm.users where email = 'same.person@example.test' order by org_id");
    assert.deepEqual(rows.map((r) => r.org_id), [ORG_A, ORG_B]);
  });

  test("crm_app cannot read the meeting app's tables", async () => {
    const [{ exists }] = await q(owner, "select to_regclass('public.meetings') is not null as exists");
    if (!exists) return;
    await asApp(ORG_B, B.mgr, async (c) => {
      const r = await attempt(c, "select count(*) from public.meetings");
      assert.equal(r.code, "42501");
    });
  });

  test("the audit log is append-only for crm_app", async () => {
    await asApp(ORG_B, B.mgr, async (c) => {
      const del = await attempt(c, "delete from crm.audit_log");
      assert.equal(del.code, "42501");
    });
  });
});

// ---------------------------------------------------------------------------
describe("self-serve organizations", () => {
  const provision = (c, auth, email, org, max = 5) =>
    q(c, "select crm.provision_org($1, $2, $3, $4, $5) as id", [auth, email, "New Owner", org, max]).then((r) => r[0].id);

  test("sign-up creates an org with its owner and every default it needs", async () => {
    await asApp(null, null, async (c) => {
      const org = await provision(c, "auth-new-1", "Owner@NewCo.test", "NewCo");
      // The new org and its owner are now the request context.
      const [ctx] = await q(c, "select crm.current_org() org, crm.current_app_user() usr");
      assert.equal(ctx.org, org);
      const [counts] = await q(c, `select
        (select count(*)::int from crm.organizations) orgs,
        (select count(*)::int from crm.roles) roles,
        (select count(*)::int from crm.pipeline_stages) stages,
        (select count(*)::int from crm.company_classifications) classes,
        (select count(*)::int from crm.contact_roles) contact_roles,
        (select count(*)::int from crm.users) users,
        (select email from crm.users) email,
        (select crm.permission_effect(crm.current_app_user(), 'admin.billing')::text) billing`);
      assert.deepEqual(counts, { orgs: 1, roles: 4, stages: 6, classes: 9, contact_roles: 9, users: 1, email: "owner@newco.test", billing: "allow" });
      // Works straight away: a company (defaults to 'prospect') and a deal in the default pipeline.
      const [co] = await q(c, "insert into crm.companies (name, owner_user_id) values ('First customer', crm.current_app_user()) returning id");
      await q(c, `insert into crm.deals (name, pipeline_id, stage_id, company_id, owner_user_id)
        select 'First deal', p.id, s.id, $1, crm.current_app_user() from crm.pipelines p join crm.pipeline_stages s on s.pipeline_id = p.id and s.sort_order = 1`, [co.id]);
      const memberships = await q(c, "select org_id, role_key from crm.memberships_for('auth-new-1')");
      assert.deepEqual(memberships, [{ org_id: org, role_key: "owner" }]);
    });
  });

  test("one identity can only own a limited number of orgs", async () => {
    await asApp(null, null, async (c) => {
      await provision(c, "auth-cap", "cap@x.test", "First", 1);
      const r = await attempt(c, "select crm.provision_org('auth-cap', 'cap@x.test', 'Cap', 'Second', 1)");
      assert.equal(r.code, "54000");
    });
  });

  test("sign-up needs an identity, an email and an org name", async () => {
    await asApp(null, null, async (c) => {
      for (const args of [["", "a@x.test", "Org"], ["auth", "", "Org"], ["auth", "a@x.test", "  "]]) {
        const r = await attempt(c, "select crm.provision_org($1, $2, 'n', $3)", args);
        assert.equal(r.code, "22023");
      }
    });
  });

  test("an invitation adds the invited email to that org only, once", async () => {
    await asApp(null, null, async (c) => {
      const org = await provision(c, "auth-inviter", "boss@team.test", "Team");
      const [role] = await q(c, "select id from crm.roles where key = 'member'");
      await q(c, "insert into crm.invitations (email, role_id, token_hash) values ('mate@team.test', $1, 'hash-ok')", [role.id]);
      await q(c, "insert into crm.invitations (email, token_hash, expires_at) values ('late@team.test', 'hash-old', now() - interval '1 day')");

      const wrong = await attempt(c, "select crm.accept_invitation('hash-ok', 'auth-mate', 'someone.else@team.test', 'Mate')");
      assert.equal(wrong.code, "42501", "a different email must not redeem the invitation");
      const expired = await attempt(c, "select crm.accept_invitation('hash-old', 'auth-late', 'late@team.test', 'Late')");
      assert.equal(expired.code, "P0002");

      const [{ id }] = await q(c, "select crm.accept_invitation('hash-ok', 'auth-mate', 'Mate@Team.test', 'Mate') as id");
      assert.equal(id, org);
      const [m] = await q(c, "select org_id, role_key from crm.memberships_for('auth-mate')");
      assert.deepEqual(m, { org_id: org, role_key: "member" });
      const again = await attempt(c, "select crm.accept_invitation('hash-ok', 'auth-other', 'mate@team.test', 'Mate')");
      assert.equal(again.code, "P0002", "an invitation can be used once");
    });
  });

  test("a new org sees nothing from existing orgs", async () => {
    await asApp(null, null, async (c) => {
      await provision(c, "auth-new-2", "solo@new2.test", "New2");
      for (const t of ["deals", "companies", "contacts", "users", "tasks", "organizations"]) {
        const [r] = await q(c, `select count(*) filter (where ${t === "organizations" ? "id" : "org_id"} in ($1, $2))::int n from crm.${t}`, [ORG_A, ORG_B]);
        assert.equal(r.n, 0, `${t}: rows from existing orgs visible`);
      }
    });
  });
});
