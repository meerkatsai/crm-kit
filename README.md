# crm-kit

Field CRM for field sales reps and complex B2B sales operations. It comes with the Tailwind design kit it is built from and the Postgres and TypeScript data primitives behind it. It is designed to run on the Meerkats backend (context layer, event layer and Human Command approvals).

**Live app:** https://vinay-mys.github.io/crm-kit/app/ (sample data, saved in your browser)

| Folder | What's in it |
|---|---|
| [`app/`](app/) | The Field CRM web app. No build step: vanilla ES modules, hash router, localStorage. See [`app/README.md`](app/README.md) for features and the Meerkats backend map. |
| [`kit/`](kit/) | Reusable Tailwind design kit for a CRM in any vertical: v4 `@theme` tokens, v3 config, component layer, vertical config and a showcase page (`kit.html`). |
| [`primitives/`](primitives/) | CRM data model. `schema.sql` (v1, lead CRM) and `schema_v2.sql` (complex B2B, field sales, settings and admin: 63 more tables, RLS, stage gates, lead conversion, permissions), with seeds and TypeScript types. |
| [`build/`](build/) | Tailwind source for the app's stylesheet. |

## What the app covers

- **Selling:** Today plan, pipeline with enforced stage gates, deal rooms (buying committee, mutual plan, trials, quotes), accounts with sites and installed base, contacts.
- **Field:** route planning, geofenced check-in, voice debrief.
- **AI:** Talk to Tayra (voice and chat), Ask, morning briefing, AI drafts held in Human Command until approved.
- **Admin:** settings modelled on Otto, including roles and 38 permissions with an org policy (allow, approve or deny), team and org chart, custom fields, products, notification matrix, CSV import, API tokens and an audit log.

Switch **Viewing as** at the bottom of the sidebar to see the app as a rep (Priya), a manager (Rohan) or the owner (Neha).

## Run locally

```bash
cd app && python3 -m http.server 8000   # open http://localhost:8000
```

Rebuild the CSS after changing classes:

```bash
npx @tailwindcss/cli -i build/app.src.css -o app/css/app.css
```

## Outside Claude

Inside a Claude artifact, the app can use Claude for drafting and Ask, browser dictation, and the live Meerkats `crm` MCP connector. Hosted anywhere else, such as GitHub Pages, AI features fall back to rule-based logic, and the Meerkats live tab shows as unavailable. To use the live connector outside Claude, point `app/js/meerkats.js` at the Meerkats API.
