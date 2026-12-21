// Applies the CRM migrations to schema crm, in order, each in its own transaction.
//
//   DATABASE_URL=postgres://<owner>@<direct host>/db node db/migrate.mjs [--demo-seed]
//
// Use the owner role and the direct (non-pooler) host: migrations create roles and change
// ownership-level settings. The app itself never uses this role; it connects as a login
// role granted crm_app.
//
// --demo-seed loads primitives/seed.sql and seed_v2.sql (the "Acme CRM Demo" org) right
// after the base schema, before tenant isolation, so the isolation migration also runs
// over existing data. Never use it on a production database.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");

export const MIGRATIONS = [
  {
    id: "0001_base_schema",
    sql: () => "create schema if not exists crm;\nset local search_path = crm, pg_catalog;\n" +
      read("primitives/schema.sql") + "\n" + read("primitives/schema_v2.sql"),
    demoSeed: () => "set local search_path = crm, pg_catalog;\n" + read("primitives/seed.sql") + "\n" +
      read("primitives/seed_v2.sql") + "\nselect set_config('crm.org_id', '', false);", // the seed sets it for the session
  },
  {
    id: "0002_tenant_isolation",
    sql: () => "set local search_path = crm, pg_catalog;\n" + read("db/migrations/0002_tenant_isolation.sql"),
  },
  {
    id: "0003_global_catalogs",
    sql: () => "set local search_path = crm, pg_catalog;\n" + read("db/migrations/0003_global_catalogs.sql"),
  },
  {
    id: "0004_org_provisioning",
    sql: () => "set local search_path = crm, pg_catalog;\n" + read("db/migrations/0004_org_provisioning.sql"),
  },
  {
    id: "0005_voice_onboarding",
    sql: () => "set local search_path = crm, pg_catalog;\n" + read("db/migrations/0005_voice_onboarding.sql"),
  },
  {
    id: "0006_staff_onboarding",
    sql: () => "set local search_path = crm, pg_catalog;\n" + read("db/migrations/0006_staff_onboarding.sql"),
  },
  {
    id: "0007_call_engine",
    sql: () => "set local search_path = crm, pg_catalog;\n" + read("db/migrations/0007_call_engine.sql"),
  },
  {
    id: "0008_deepgram_agent",
    sql: () => "set local search_path = crm, pg_catalog;\n" + read("db/migrations/0008_deepgram_agent.sql"),
  },
];

export async function migrate(client, { demoSeed = false, log = console.log } = {}) {
  await client.query(`create schema if not exists crm_meta;
    revoke all on schema crm_meta from public;
    create table if not exists crm_meta.migrations (id text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await client.query("select id from crm_meta.migrations")).rows.map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await client.query("begin");
    try {
      await client.query(m.sql());
      if (demoSeed && m.demoSeed) await client.query(m.demoSeed());
      await client.query("insert into crm_meta.migrations (id) values ($1)", [m.id]);
      await client.query("commit");
      log(`applied ${m.id}`);
    } catch (err) {
      await client.query("rollback");
      throw new Error(`${m.id} failed: ${err.message}`, { cause: err });
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("Set DATABASE_URL to the owner role's direct connection string.");
    process.exit(1);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await migrate(client, { demoSeed: process.argv.includes("--demo-seed") });
  } finally {
    await client.end();
  }
}
