// Creates (or rotates) the LOGIN role the CRM API connects as, granted crm_app and nothing else.
//
//   DATABASE_URL=<owner, direct host> node db/create-login-role.mjs crm_api --env-file <path> --env-key KEY
//
// Make it with SQL, as here, not in the Neon console or API: roles made there join
// neon_superuser, which reaches every table in the database. The API refuses to start as one.
//
// The password is generated here and written only to the env file you name (a git-ignored
// file locally, or copy it from there into the host's secret settings). It is never printed.

import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import pg from "pg";

const [, , role, ...rest] = process.argv;
const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
const envFile = flag("--env-file");
const envKey = flag("--env-key") ?? "DATABASE_URL";
const ownerUrl = process.env.DATABASE_URL;

if (!role || !/^[a-z_][a-z0-9_]{2,40}$/.test(role) || !envFile || !ownerUrl) {
  console.error("Usage: DATABASE_URL=<owner url> node db/create-login-role.mjs <role> --env-file <path> [--env-key KEY]");
  process.exit(1);
}

const password = randomBytes(24).toString("base64url");
const client = new pg.Client({ connectionString: ownerUrl });
await client.connect();
try {
  const exists = (await client.query("select 1 from pg_roles where rolname = $1", [role])).rowCount > 0;
  const lit = (await client.query("select quote_literal($1) as l", [password])).rows[0].l;
  await client.query(exists
    ? `alter role ${role} with login password ${lit}`
    : `create role ${role} login nosuperuser nobypassrls nocreatedb nocreaterole inherit password ${lit} in role crm_app`);
  await client.query(`alter role ${role} set search_path = crm, pg_catalog`);
  const check = (await client.query(`select r.rolbypassrls, pg_has_role($1, 'crm_app', 'usage') app,
      exists (select 1 from pg_roles s where s.rolname = 'neon_superuser' and pg_has_role($1, s.oid, 'member')) neon_admin
    from pg_roles r where r.rolname = $1`, [role])).rows[0];
  if (check.rolbypassrls || !check.app || check.neon_admin) throw new Error(`role ${role} is not safe: ${JSON.stringify(check)}`);

  const url = new URL(ownerUrl);
  url.username = role;
  url.password = password;
  url.hostname = url.hostname.includes("-pooler.") ? url.hostname : url.hostname.replace(/^([^.]+)/, "$1-pooler");
  const line = `${envKey}="${url.toString()}"`;
  if (existsSync(envFile) && new RegExp(`^${envKey}=`, "m").test(readFileSync(envFile, "utf8"))) {
    writeFileSync(envFile, readFileSync(envFile, "utf8").replace(new RegExp(`^${envKey}=.*$`, "m"), line));
  } else {
    appendFileSync(envFile, `\n# Login role ${role} (granted crm_app), pooled host\n${line}\n`, { mode: 0o600 });
  }
  console.log(`${exists ? "rotated" : "created"} ${role}; connection string written to ${envFile} as ${envKey}`);
} finally {
  await client.end();
}
