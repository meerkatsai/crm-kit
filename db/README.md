# CRM database: many organizations, one Postgres

The CRM lives in schema `crm` of the Neon database it shares with the meeting app (Neon project `meeting_app`). Organizations share every table, and Postgres itself keeps their data apart. Code that forgets to filter by org gets zero rows, never another org's.

| File | What it does |
|---|---|
| `migrate.mjs` | Applies migrations in order, each in one transaction, and records them in `crm_meta.migrations`. |
| `migrations/0002_tenant_isolation.sql` | Makes the base schema (`primitives/schema.sql` + `schema_v2.sql`, migration 0001) safe for many orgs. |
| `migrations/0003_global_catalogs.sql` | The `permissions` and `notification_types` rows every org needs, without the demo seed. |
| `migrations/0004_org_provisioning.sql` | The three functions that run before an org is chosen: list memberships, create an org, accept an invitation. |
| `migrations/0005_voice_onboarding.sql` | Voice onboarding: the org's locale and profile columns, onboarding sessions, and the voice service's one-call lookup. |
| `migrations/0006_staff_onboarding.sql` | Two read-only functions that let Meerkats staff list and open onboarding calls across organizations. |
| `migrations/0007_call_engine.sql` | Records which voice agent each onboarding call used; the staff functions return it. |
| `migrations/0008_deepgram_agent.sql` | Adds Deepgram's Voice Agent to the voice agents a call can record. |
| `create-login-role.mjs` | Creates the API's login role with SQL, granted `crm_app` and nothing else. |
| `test/isolation.test.mjs` | 28 tests: catalog checks for structure, checks as `crm_app` for what each org can read and write, and self-serve sign-up. |
| `test/fixture.sql` | A small but complete org, loaded into two orgs for the tests. |

## The rules

1. **Every customer-data table has `org_id NOT NULL`**, defaulting to the request's org. The only exceptions are the global catalogs `permissions`, `notification_types` and `fx_rates`, which `crm_app` can only read.
2. **Row-level security is enabled and forced on every tenant table**, with one policy checking `org_id` on reads and writes. With no org in the request context, every table returns nothing.
3. **Foreign keys between tenant tables include `org_id`**, as in `(org_id, deal_id) → deals(org_id, id)`. A row can't point at another org's row, even when written by a role that bypasses RLS.
4. **Per-record visibility fails closed.** Deals, contacts and companies are visible to their owner, people they're shared with, managers with team access, and roles with view-all. With no user in the context, none are visible. Private memories stay with their owner.
5. **Uniqueness is per org.** For example, the same email can be a user in two orgs.
6. **Views run with the caller's rights**, and every function pins its `search_path`. Only six functions run as their definer, and the tests fail if any other does. Three are the steps that happen before an org is chosen:
   - `crm.memberships_for(auth_id)` lists the orgs an identity is an active user in.
   - `crm.provision_org(auth_id, email, name, org_name, max_owned)` creates an org with its defaults (4 roles with permissions, org policies, the 6-stage "New business" pipeline, classifications, contact roles, a 14-day trial) and makes the caller its owner. It refuses past `max_owned` orgs per identity.
   - `crm.accept_invitation(token_hash, auth_id, email, name)` joins an org, only for the invited email and only once.
   The other three serve voice onboarding:
   - `crm.onboarding_call_context(session, token_hash)` lets the voice service act for the one call it holds a token for.
   - `crm.staff_onboarding_sessions(limit)` and `crm.staff_onboarding_session(id)` read onboarding calls across orgs, for the Meerkats staff page. They return only the session, the org's name and the caller's name and email. The API calls them only for a verified email in `STAFF_EMAILS`.
7. **The app's database role is `crm_app`.** It can't bypass RLS, owns nothing, sees no schema but `crm` (no meeting-app tables, no `neon_auth`), and can only append to `audit_log`.

## How the API must use it

- **Connect** as a LOGIN role granted `crm_app`, never as `neondb_owner`. The owner has BYPASSRLS on Neon. Create the login role per environment with `create-login-role.mjs`, outside migrations, so no password lands in the repo. Don't create it in the Neon console: roles made there join `neon_superuser`.
- **Set the context first** in every transaction: `select crm.set_request_context($org, $user)`. Take the org from the signed-in user's membership (`crm.users.auth_user_id` = the Neon Auth `sub`), never from the browser. The settings are transaction-local, so this is safe on Neon's pooled connections.
- **Use one access path.** All database access goes through one `dbFor(orgId)` function. Today it always returns the shared database. Later it can route an org that needs a dedicated Neon project.

## Run

```bash
# Apply migrations (owner role, direct host, not -pooler)
DATABASE_URL=<owner connection string> npm run db:migrate

# Isolation tests: DESTRUCTIVE, they drop schema crm. Only on a throwaway Neon branch.
CRM_TEST_DATABASE_URL=<branch owner connection string> CRM_TEST_ALLOW_RESET=1 npm run test:db
```

## Known follow-ups

- **Visibility performance.** `can_see()` runs once per row on deals, contacts and companies. That's fine at current sizes; measure it once orgs reach tens of thousands of deals.
- **Removing members.** There is no endpoint yet to deactivate a user or revoke an invitation. Membership is checked on every request, so setting `users.status` away from `active` takes effect at once.
