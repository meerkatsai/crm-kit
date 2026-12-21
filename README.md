# crm-kit

Field CRM for field sales reps and complex B2B sales operations. It comes with the Tailwind design kit it is built from and the Postgres and TypeScript data primitives behind it. It is designed to run on the Meerkats backend (context layer, event layer and Human Command approvals).

**Live app:** https://crm-kit-wl2b.onrender.com. Sign in to use your own organization's data, stored in Postgres through [`api/`](api/README.md), or open the demo (sample data, saved in your browser).

| Folder | What's in it |
|---|---|
| [`app/`](app/) | The Field CRM web app. No build step: vanilla ES modules, hash router, localStorage. See [`app/README.md`](app/README.md) for features and the Meerkats backend map. |
| [`kit/`](kit/) | Reusable Tailwind design kit for a CRM in any vertical: v4 `@theme` tokens, v3 config, component layer, vertical config and a showcase page (`kit.html`). |
| [`primitives/`](primitives/) | CRM data model. `schema.sql` (v1, lead CRM) and `schema_v2.sql` (complex B2B, field sales, settings and admin: 63 more tables, RLS, stage gates, lead conversion, permissions), with seeds and TypeScript types. |
| [`build/`](build/) | Tailwind source for the app's stylesheet. |
| [`api/`](api/) | The HTTP API the app uses when you sign in: Neon Auth sign-in, self-serve organizations, and every read and write checked against the org's roles and row-level security. See [`api/README.md`](api/README.md). |
| [`db/`](db/) | Multi-tenant database layer: migrations that put the CRM in schema `crm` with per-organization isolation (forced RLS, org-scoped foreign keys, a restricted `crm_app` role) and the tests that prove it. See [`db/README.md`](db/README.md). |

## What the app covers

- **Selling:** Today plan, pipeline with enforced stage gates, deal rooms (buying committee, mutual plan, trials, quotes), accounts with sites and installed base, contacts.
- **Field:** route planning, geofenced check-in, voice debrief.
- **AI:** Talk to Tayra (voice and chat), Ask, morning briefing, AI drafts held in Human Command until approved.
- **Admin:** settings modelled on Otto, including roles and 38 permissions with an org policy (allow, approve or deny), team and org chart, custom fields, products, notification matrix, CSV import, API tokens and an audit log.

In the demo, switch **Viewing as** at the bottom of the sidebar to see the app as a rep (Priya), a manager (Rohan) or the owner (Neha).

## Signed in

The first screen asks you to sign in, create an account, or explore the demo. Accounts are Neon Auth accounts on the database branch the API uses. A new account confirms its email with a 6-digit code, then sets up its own organization; people join others by invitation.

Signed in, accounts, sites, installed base, contacts, deals, the buying committee, notes, tasks, visits and quotes are saved to the server, and the pipeline and its stage gates are the org's own. The server checks every gate: if it refuses a move, the deal goes back and the app says what is missing. Specs, trials, mutual plans, line items, approvals, Ask history and most settings are not in the API yet, so they stay in the browser that made them. The browser keeps only those, never the org's records.

The app finds the API by itself: `http://localhost:8787` when it runs on localhost, the hosted API otherwise. Add `?api=<url>` to the address to use another one.

## Run locally

```bash
npm install
npm run dev          # builds the CSS, serves app/ at http://localhost:8000
```

To sign in locally, run the API too ([`api/README.md`](api/README.md#run-it)) with `CORS_ORIGINS=http://localhost:8000`.

No bundler is needed: the app is plain ES modules. After changing Tailwind classes in `app/` or `kit/`, run `npm run build:css` (or `npm run watch:css` while you work). The compiled `app/css/app.css` is committed so GitHub Pages can serve the app as-is.

## Outside Claude

Inside a Claude artifact, the app can use Claude for drafting and Ask, browser dictation, and the live Meerkats `crm` MCP connector. Hosted anywhere else, such as GitHub Pages, AI features fall back to rule-based logic, and the Meerkats live tab shows as unavailable. To use the live connector outside Claude, point `app/js/meerkats.js` at the Meerkats API.
