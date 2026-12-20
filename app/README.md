# Field CRM: field sales and complex B2B on Meerkats

A working CRM front end built from the **CRM Design Kit** (Tailwind tokens and components) and the **field-sales PRD**. It runs on a demo dataset shaped like the Meerkats context and event layer. Its **Meerkats live** tab reads and writes your real workspace through the `crm` connector.

## Run it
- **Hosted:** the published artifact. AI features use Claude through the page's `sample` capability. Dictation and the spoken briefing use `dictation` and `tts`. Live data uses `mcp` → `crm`.
- **Locally:** `python3 -m http.server` in this folder, then open `index.html`. Without Claude, rule-based fallbacks run and the app stays usable.
- **Rebuild CSS:** the source is `crm-kit/theme.css` + `crm-kit/components.css`, compiled with the Tailwind v4 CLI (`@source` on `index.html` and `js/`).

## What's in it (PRD coverage)
| PRD area | Screen | Behaviour |
|---|---|---|
| Field loop (F3–F6) | Today, Visits | Route map and order, check-in and check-out, dictated debrief → AI extracts tasks, promises, stage, buying committee, specs and follow-up email → staged in Human Command |
| Deal state machine (§7) | Pipeline, Deal | 8 gated stages; a blocked move explains why, is logged as `deal.stage_blocked`, offers fix tasks, and a manager can override |
| Buying committee | Deal › Buying committee | Required roles per stage, met or not met, influence, sentiment |
| Mutual action plan | Deal › Mutual plan | Milestones with owner on our side, theirs or both; slips lower health |
| Quote to order | Deal › Products & quote | Line items from the catalog; quotes above the rep discount limit go to Manager approvals; PO → Won |
| Samples, trials, specs | Deal › Specs & trials | Spec registry exactly as stated; trial status with results |
| Health and what could slip | Deal, Today | Score from 9 signals (quiet days, missing roles, economic buyer not met, single-threaded, overdue tasks, slipped milestones, broken promises, quote expiry, past close date) |
| Human Command (APR) | Human Command | My queue and Manager approvals; approve, edit-and-approve, reject; mirrors `inbox_approve {id, edited}` |
| Voice (VOX) | Talk to Tayra (V key) | Dictate or type → intent → editable confirmation card → write with `source: voice` |
| Ask (ASK) | Ask | Claude with page tools (`list_deals`, `get_deal`, `list_tasks`, `list_visits`), grounded on CRM data |
| Event layer | Activity | Every change as `{event_type, event_category, source, occurred_at, metadata}` |
| Roles | "Viewing as" | Rep sees own records; manager sees the team, the team table and Manager approvals |

## Meerkats backend mapping
| App concept | Meerkats today | Tool or endpoint |
|---|---|---|
| Stages with kind (open, booked, won, lost) | ✅ Lead stages | `crm_lead_stages_list`, `crm_lead_stage_create` |
| Move stage, with previous stage and time entered | ✅ | `crm_lead_set_stage` |
| Event timeline `{event_type, category, source, metadata}` | ✅ Same shape | `crm_lead_timeline`, `crm_lead_log_event` |
| Human Command (staged actions) | ✅ Inbox | `inbox_list`, `inbox_approve {id, edited}`, `inbox_reject` |
| Risk score and factors | ✅ On contacts (`risk_score`, `risk_factors`) | `crm_leads_list` (risk_min, risk_max) |
| Custom vertical fields | ✅ `vertical_fields` | contacts |
| Automations (gates, timers, nudges) | ✅ Automation engine with versions and tests | `automation_*`, `get_flow_dsl_spec`, `validate_flow` |
| Metrics, forecast inputs | ✅ Semantic metrics | `metrics_catalog`, `metrics_query` |
| Knowledge (playbooks, pricing policy) | ⚠️ Route returned 404 on 2026-12-20 | `knowledge_ask`, `knowledge_search` |
| Accounts, sites, installed base | ❌ Contacts are person-centric | **Gap:** company, site and asset entities |
| Deals separate from contacts, line items, quotes | ❌ | **Gap:** deal, line item and quote entities |
| Buying committee (contact ↔ deal roles) | ❌ | **Gap:** stakeholder join table |
| Stage gates (entry criteria) | ⚠️ State machines are core, not exposed per stage | **Gap:** stage `entry_criteria` evaluated server-side, with blocked-move events |
| Visits with geo and check-in | ❌ | **Gap:** visit entity plus `visit.*` events |

The app's `js/meerkats.js` lists the exact tools the page calls. `js/store.js` is the reference for the missing entities: it mirrors the Meerkats event shape, so moving it server-side means swapping `store` calls for API calls, not redesigning screens.

## Files
- `index.html` · `css/app.css` (compiled kit)
- `js/app.js` (shell, router, voice) · `js/store.js` (state, gates, health, events) · `js/ai.js` (Claude features plus fallbacks) · `js/meerkats.js` (live adapter) · `js/seed.js` (fictional demo company)
- `js/views/*.js`: today, pipeline, deal, visits, accounts, tasks, approvals, ask, activity, live, settings

## Assumptions
- Demo data is fictional: Northstar Automation selling to Indian plants, in INR. Edits persist in the viewer's browser (localStorage); Settings has a reset.
- Signed in, the app loads the organization from the API (`js/cloud.js`, `js/api.js`) and sends each change back to it in order. When the server refuses a change, the app shows why and reloads what the server has. What the server stores and what stays in the browser is listed in the main README.
- GPS check-in is simulated with a timestamp, because the artifact sandbox has no location access.
- Live writes (stage moves, approvals) change your real Meerkats workspace and always ask for confirmation first.

## Contacts, settings and access control (v2)

Built from the gaps found in the CRM primitives and from Otto's settings screens. Everything below is enforced in the app, not just displayed.

| Area | What it does |
|---|---|
| **Contacts** | List with search, account and deal-role filters, "not contacted 30d", "do not contact" and archived views. Contact page shows the deals and roles they're on, their timeline, details, consent and custom fields. You can log a call, WhatsApp or meeting (this stamps last-contacted on the contact and the buying committee), send email (subject to policy), add them to a deal, or archive them. Duplicate emails are refused. |
| **Accounts** | Create and edit accounts, and add sites and installed base (including competitors' equipment). The visit cadence comes from the account's tier (A/B/C, set in Settings). |
| **Roles and policy** | 4 system roles (Owner, Admin, Manager, Rep) plus custom roles, with 38 permissions in 10 groups. An org policy per permission (allow, approve or deny) caps every role and every agent. Data visibility follows the permissions: own records, your team's (via the org chart), or all. |
| **Policy in action** | By default, outbound email, contact export and discounts above the limit go to Human Command. Only roles with "Approve staged actions" can decide them. An approved export appears as a download for the person who requested it. |
| **Settings: personal** | Profile, preferences (hide menu items, start page, follow-along during calls), notification matrix (12 types × 6 channels, SMS only after opt-in, briefing time), AI personalization (context, Morning Espresso signals, what Tayra learned), connected accounts. |
| **Settings: organization** | General (name, note-taker, domains, shared inboxes), org notification defaults and shared channels, team (invite, role, manager, suspend), org chart, roles and policy. Sales setup covers stage-gate toggles, custom fields (contacts, accounts, deals), sectors (rename and merge), contact roles, company types, products and the price-reason rule. It also holds quote, field and meeting rules. AI and automation covers company context, brief rules, agent autonomy and automations. Integrations is the last org screen. |
| **Administration** | CSV import for contacts or accounts, with column mapping, dedupe and history. Developer tokens are SHA-256 hashed and shown once. The audit log covers AI decisions, policy approvals and every settings change. Billing shows seats and usage. |
| **Automations** | Run daily when the app opens: a re-engage task for quiet deals, a follow-up task for expiring quotes, fix tasks when a gate blocks a move, and manager approval for large discounts (always on). |

Org screens are read-only without the matching permission, and administration screens are hidden from people who don't have it.

**Demo limitations:** connecting Gmail, Slack, HubSpot and similar records the choice but doesn't sign in to the provider. Meerkats is the only live connection.
