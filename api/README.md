# crm-api

The HTTP API for the CRM. Many organizations share one Postgres database, and every
request is limited to one organization by row-level security in the database (see
[../db/README.md](../db/README.md)). People sign in with the same Neon Auth accounts as the
meeting app.

Stack: Hono, node-postgres, jose, zod. It matches the meeting app's API.

## How a request is kept inside one organization

1. **Who is this?** The request carries `Authorization: Bearer <credential>`. That is either a
   session key from `/auth/sign-in` or a Neon Auth JWT. Neon Auth's signature is checked. The
   result is an identity: a Neon Auth user id and an email, with no organization yet.
2. **Which org, and are they in it?** Org routes are `/orgs/:orgId/...`. In the same
   transaction that does the work, `crm.memberships_for(authId)` must list that org. If it
   doesn't, the answer is 403. That one statement also calls `crm.set_request_context(org, user)`.
3. **The database does the rest.** Every table has forced row-level security on `org_id`.
   Foreign keys include `org_id`, so a record can't point at another org's record. The API
   connects as a login role that belongs to `crm_app`, and that role cannot bypass any of it.
   A bug in a route can return the wrong rows of the *same* org at worst, never another org's.

The API refuses to start if its database role could see across organizations: the owner,
anything with BYPASSRLS, or a member of `neon_superuser`.

## Endpoints

| | |
|---|---|
| `POST /auth/sign-up`, `/auth/sign-in`, `/auth/sign-out` | Through Neon Auth. Returns `{ session }` to use as the bearer credential. When the branch requires a verified email, sign-up answers 202 `{ verify: true }` and Neon Auth emails a code; signing in before verifying answers 403 with `details.verify`, and a new code is sent. |
| `POST /auth/verify-email` `{ email, code }` | Checks the emailed code. Returns `{ session }`, or `{ verified: true }` if the branch doesn't sign people in after verifying. |
| `POST /auth/resend-code` `{ email }` | Emails a new code. Answers the same whether or not the account exists. |
| `GET /me` | The identity and the orgs it belongs to, with its role in each. |
| `POST /orgs` | Self-serve: creates an org with default roles, pipeline and settings; the caller becomes its owner. At most `MAX_OWNED_ORGS` per person. |
| `POST /invitations/accept` `{ token }` | Joins the org that sent the invitation. Works only for the invited email, once that email is verified, and only once. |
| `GET /orgs/:orgId` | The org, the caller's user, role and effective permissions. |
| `GET /orgs/:orgId/members` | Needs `teammates.view`. |
| `POST /orgs/:orgId/invitations` | Needs `admin.team`. Returns the token once; only its hash is stored. |
| `GET /orgs/:orgId/pipelines` | Pipelines with their stages. |
| `GET /orgs/:orgId/activities?deal_id=…&limit=…` | The timeline, newest first. At most 500. |
| `GET /orgs/:orgId/deal-contacts?deal_id=…&contact_id=…` | The buying committee rows: role, influence, stance. |
| `PUT /orgs/:orgId/deals/:id/contacts/:contactId` | Adds a contact to a deal's buying committee or changes their role, influence or stance. The contact must be in the same org. Committee roles feed the stage gates. |
| `DELETE /orgs/:orgId/deals/:id/contacts/:contactId` | Takes them off the committee. |
| `POST /orgs/:orgId/deals/:id/stage` `{ stageId }` | Runs the stage gate. A 422 lists what is missing. |
| `GET, POST /orgs/:orgId/{companies,sites,assets,contacts,deals,visits,tasks,notes,quotes}` | List (filters, `q=`, `limit`, `offset`, `include_archived=true`) and create. A create may carry its own `id` (a UUID), so the web app can show a record before the server answers; an id already used anywhere is refused with 409. |
| `GET, PATCH, DELETE /orgs/:orgId/{…}/:id` | Read, change, archive (or delete where there is no archive). |

Every route checks the role permission it needs (`crm.permission_effect`). Deals, contacts
and companies also apply the visibility rules: reps see their own records, managers see their
reports' records.

## Run it

```bash
npm install
DATABASE_URL=… NEON_AUTH_BASE_URL=… NEON_AUTH_ORIGIN=… npm run dev
```

| Variable | |
|---|---|
| `DATABASE_URL` | A login role made with `db/create-login-role.mjs`, on the pooled host. Never `neondb_owner`. |
| `NEON_AUTH_BASE_URL` | The Neon Auth URL of the branch, with its path (`…/neondb/auth`). Same as the meeting app's. |
| `NEON_AUTH_ORIGIN` | This API's public origin. It must be in Neon Auth's trusted domains. |
| `CORS_ORIGINS` | Comma-separated origins of the web app. |
| `MAX_OWNED_ORGS` | Default 5. |

### Email verification

Turn it on per branch in Neon Auth's email and password settings: require verification, send a code at sign-up and at sign-in, and sign people in after verifying. The API and the web app handle the code step. Neon's shared sender is for development; for real users set your own SMTP sender in the same settings.

Unverified people can't accept invitations, because invitations are matched by email. `neon-auth.ts` is a copy of the meeting app's: its sign-up now returns `null` when a code was sent, and it gained `verifyEmail` and `sendVerificationCode`. Bring those changes to the meeting app's copy before turning verification on for a branch it uses.

### Database login role

```bash
DATABASE_URL=<owner, direct host> node ../db/create-login-role.mjs crm_api --env-file <file> --env-key DATABASE_URL
```

This creates the role with SQL, so it doesn't join `neon_superuser`. Roles made in the Neon
console do. It writes the connection string to the file you name and never prints the
password.

## Tests

These run against a real Neon branch as the real login role. **They rebuild schema `crm`.**
Use a throwaway branch only.

```bash
CRM_TEST_DATABASE_URL=<owner, direct> CRM_TEST_API_DATABASE_URL=<login role> CRM_TEST_ALLOW_RESET=1 npm test
```

33 tests: 23 against the database, and 10 for sign-in (`test/auth.test.ts`, no database needed). Sign-in tokens are signed locally with a test key and checked by the same code that checks
real Neon Auth tokens. `DEBUG_CALLS=1` prints every failed call.
