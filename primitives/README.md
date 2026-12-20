# AI CRM Lite: build primitives

Built from **"Prompts To Build AI CRM (MVP)"** (Sukin Shetty, Lovable prompt guide, 20 pages, Scribd #1058224073), all 20 pages read.
The guide is a 9-step prompt sequence for Lovable. This pack turns it into primitives you can build on in any stack.

| File | What it gives you |
|---|---|
| `schema.sql` | 6 tables, 7 enums, 4 triggers (business rules), 4 views (KPIs, risk signals, feed) and `get_lead_context()` |
| `seed.sql` | International seed data with USD values (the guide asks for both) |
| `schema_v2.sql` + `seed_v2.sql` | **v2:** 63 more tables for complex B2B and field sales, plus settings and admin (see the v2 section below) |
| `primitives_v2.ts` | v2 types, permission gate, stage gates, quote rules, custom-field validator, automation spec, notification resolution, health score, `SETTINGS_MAP` |
| `primitives.ts` | Types, `LeadInput`/`TaskInput` Zod forms, the `CrmActions` contract, an `LlmPort`, **5 AI feature contracts**, `runFeature()`, the voice intent schema plus confirmation state machine, and the UI surface map |

Tested: the schema and seed run on Postgres (PGlite). The triggers produce the right activity types for manual, AI and voice writes. `primitives.ts` typechecks under `--strict`. A smoke test shows the AI runner rejecting a made-up evidence ID and retrying.

---

## v2: what the guide left out (complex B2B, field sales, settings and admin)

The guide builds a single-object "lead" CRM. That is fine for an MVP. It can't run a B2B or field team, because it has no contacts, no companies, no deals separate from leads, no buying committee, no visits and no admin layer. `schema_v2.sql` adds them as a migration on top of v1. Nothing in v1 breaks: notes, tasks and activities now also attach to deals, companies and contacts.

| Gap in v1 | v2 tables | Rule or function |
|---|---|---|
| **Contacts** (a lead was one person with a `company_name` string) | `contacts` (title, seniority, channels, consent, do-not-contact) | Unique email per org; inbound and outbound messages stamp `last_contacted_at` |
| Companies and their sites | `companies` (hierarchy, classification, sector, territory, geo), `sites` (plants, branches, geofence, visit tier), `assets` (installed base, incl. competitors') | Unique domain per org; archive + merge lineage |
| Deals separate from leads | `deals`, `pipelines`, `pipeline_stages` (kind, probability, rotting days, **gate**), `deal_stage_history` | `convert_lead()` makes company + contact + deal and moves notes and tasks; `check_stage_gate()`; lost needs a reason |
| Buying committee and deal team | `deal_contacts` (role, influence, stance), `deal_members`, `contact_roles` (required by stage) | `v_deal_coverage`: roles missing, blocker present |
| Mutual plan, trials, quoting, ERP | `deal_plan_steps`, `deal_trials`, `products`, `product_prices`, `quotes`, `quote_lines`, `erp_refs`, `fx_rates` | Off-list price needs a reason; discount above the org threshold routes to approval |
| Field work | `visits` (planned, check-in lat/lng and distance, debrief), `meetings` + attendees (notetaker, transcript, recording consent) | Check-in and completion write the timeline |
| Communication | `messages` (email, WhatsApp, SMS, call, LinkedIn; internal flag; call purpose), `reminders` (multi-channel), `attachments` | Drafts and pending items stay off the timeline until sent |
| Intelligence | `signals`, `memories` (private or business), `playbooks`, `hearing_vocabulary`, `knowledge_sources`, `org_ai_context`, `user_ai_context`, `meeting_brief_rules` | `v_deal_signals`, `get_deal_context()` (deal grounding pack), `healthScore()` |
| Multi-tenancy | `organizations`, `org_domains`, `shared_inboxes`, `org_id` on every table | Row-level security policies keyed on `crm.org_id` |
| Users, team, org chart | `users` + profile fields, `manager_id`, status; `invitations` | `reports_of()` (recursive team) |
| Roles and permissions | `roles` (custom), `permissions` (75-key catalog), `role_permissions`, `org_policies` (allow, approve or deny ceiling), `record_shares` | `permission_effect()`, `can_see()` (own, shared, team, all); one `ActionGateway` for UI, voice, agents, automations and tokens |
| Human Command and audit | `approvals` (payload, edited payload, evidence, confidence, assignee), `audit_log` (append-only) | Audit rows can't be updated or deleted |
| Automation | `ai_agents` (autonomy off, suggest, propose or act), `automations` + `automation_runs` | `AutomationSpec` (Zod): event or schedule trigger, conditions, actions |
| Settings | `notification_types`, `notification_prefs` (org default + user override), `notification_channel_routes`, `sms_consent`, `user_preferences`, `custom_field_defs`, `sectors`, `company_classifications`, `territories` | `v_effective_notification_prefs`; `customFieldsSchema()` builds a validator from field defs |
| Platform | `connected_accounts`, `org_integrations`, `external_ids` (two-way sync), `api_tokens` (MCP and developer tokens, hashed), `import_jobs`, `subscriptions` | Secrets are never stored: hashes and vault references only |

`SETTINGS_MAP` in `primitives_v2.ts` lists the 17 settings screens (personal, organization, administration), the tables behind each and the permission that unlocks it. It is benchmarked on Otto's settings.

**Run order:** `schema.sql` → `seed.sql` → `schema_v2.sql` → `seed_v2.sql`. Tested on PGlite (69 tables). The tests cover:
- lead conversion, and that re-running it does nothing
- the stage gate blocking a move, then allowing it once the champion and next step are set
- the price-change reason
- a lost deal needing a reason
- a stage from another pipeline being rejected
- the effect of each permission per role (email send → approve, billing → deny for reps)
- a manager seeing their reports' deals while a peer rep can't
- visit check-in and inbound email reaching the deal timeline
- the deal context pack
- notification preference resolution
- the audit log being immutable

`primitives_v2.ts` typechecks under `--strict`.

**Not modelled (on purpose):** commission and quota plans, contracts and renewals as their own objects (use a Renewals pipeline), marketing campaigns and attribution (Meerkats' marketing data layer covers this), and SSO/SCIM (an identity provider concern).

---

## 1. What the guide specifies, by build step

| # | Step | Primitives it needs | Where |
|---|---|---|---|
| 1 | Frontend screens: Login, Dashboard (KPI cards, recent activity, open tasks), Leads list (searchable), Lead detail (info, notes, tasks, activity, AI placeholder), Add lead form | Screens and components | `UI_MAP` |
| 2 | Backend: tables `users, leads, lead_notes, tasks, ai_suggestions, activities`; 5 FKs; 10 actions; rule "note → activity"; seed data | Schema, actions, trigger | `schema.sql`, `CrmActions` |
| 3 | Connect: real KPI counts, search/filter, detail reads, add lead/note/task with refresh, owner name resolved | Views, `getDashboard`, `listLeads` | `v_dashboard_kpis`, `v_recent_activity` |
| 4 | **Ask CRM**: question box, 4 suggested chips, grounded short answer, Copy, saved as `ask_crm` | Grounding pack, feature contract | `askCrm`, `ASK_CRM_CHIPS` |
| 5 | **Follow-up Draft**: email (subject and body), 2 WhatsApp variants, 3 nudges; cold vs active tone; no invented dates, prices or commitments; saved as `follow_up` | Contract plus post-validation | `followUp` |
| 6 | **Next Best Action**: 1 primary action with reason and 2 backups; saved as `next_best_action` | Contract | `nextBestAction` |
| 7 | **AI Task Generator**: up to 3 tasks with reason and urgency; "Add as Task" writes to `tasks` and logs `task_created_from_ai`; no duplicates | Contract, de-dup, `acceptAiTask` | `taskGenerator` |
| 8 | **Risk Alert**: Low/Medium/High with 3 reasons and 2 "attention now" items; only observable signals allowed; saved as `risk_alert` | **SQL-computed signals** plus contract | `v_lead_signals`, `riskAlert` |
| 9 | **Talk to CRM** (ElevenLabs): 4 intents (add lead, update status, add note, create task); show transcript, intent and fields before saving; confirmation required; `*_by_voice` activities | Intent schema, state machine, executor | `VoiceIntent`, `voiceReducer`, `executeVoiceIntent` |

Every AI feature has the same shape: it reads only the lead's CRM data, gives a short and practical answer, says "Not specified in available CRM data" when the data isn't there, has a Copy button, and saves its output to `ai_suggestions`.

## 2. The primitives

**Data**
- `users`, `leads`, `lead_notes`, `tasks`, `ai_suggestions`, `activities`. `activities` is an append-only timeline that every write feeds.
- Enums: status, priority, source, task status, role, suggestion type, and **`origin`** (manual, ai, voice, import, system).

**Business rules (database triggers, so the UI, AI and voice paths can't skip them)**
- Note insert logs `note_added` (or `note_added_by_voice`). This is the guide's rule.
- Task insert logs `task_created`, `task_created_from_ai` or `task_created_by_voice`, depending on origin. Task done logs `task_completed`.
- Lead insert logs `lead_created` (or `lead_created_by_voice`). A status change logs `status_changed` (or `lead_updated_by_voice`) and stamps `status_changed_at`.

**Read models**
- `v_dashboard_kpis`: total, high priority, needs follow-up, onboarded, open/overdue tasks, pipeline in USD.
- `v_lead_signals`: computes the risk signals the guide names (no recent activity, no next step, stalled status, repeated follow-up with no response, onboarding incomplete, overdue tasks) plus a `heuristic_risk` level.
- `get_lead_context(lead_id)`: **the one grounding pack every AI feature reads.**

**AI layer**
- `contextToEvidence`: turns the context into numbered lines (`[N1]`, `[T2]`, `[A3]`) so outputs can cite evidence.
- 5 `AiFeature` contracts: prompt builder, Zod output schema, `render()` for the Copy text, `postValidate()` guardrails and test checks.
- `runFeature()`: context → LLM → schema check → **citation check** (an output citing an ID that doesn't exist is rejected) → semantic guard → save to `ai_suggestions`, with one repair retry.
- Guardrails beyond the guide: a follow-up that mentions a price when the CRM has none is rejected; an AI task that duplicates an open task is rejected; a Risk Alert can move only one level away from the SQL heuristic.

**Voice**
- `VoiceIntent` is a union of the 4 intents plus `unsupported`.
- `voiceReducer` runs idle → listening → transcribing → parsing → (disambiguating) → awaiting_confirmation → executing → done. **Nothing is written before `confirm`.**
- `executeVoiceIntent` writes with `origin='voice'`, so the database logs the `*_by_voice` activities.

## 3. Build order (the guide's order, one prompt per stage, test before moving on)
Frontend → backend → connect → Ask CRM → Follow-up Draft → Next Best Action → Task Generator → Risk Alert → voice (bonus).
Each AI feature is one `AiFeature` object plus a card on Lead Detail, so after the runner exists, steps 4–8 are mostly configuration.

## 4. Acceptance checklist (condensed from the guide's test steps)
- [ ] Login, Dashboard, Leads list, Lead detail and Add lead render (static data is fine at step 1)
- [ ] The 6 tables exist, FKs are correct, seed data is present
- [ ] KPIs change with real records; search works; adding a note creates a note **and** an activity
- [ ] Ask CRM answers status, next step, summary and onboarding from evidence; saved as `ask_crm`
- [ ] Follow-up gives an email, 2 WhatsApp messages and 3 nudges, with no invented dates or prices; saved
- [ ] NBA gives 1 primary and 2 backups with grounded reasons; saved
- [ ] Task Generator gives up to 3 tasks; "Add as Task" writes `tasks` and logs `task_created_from_ai`
- [ ] Risk Alert shows Low/Medium/High with evidence-based reasons; saved
- [ ] Voice: transcript, intent and fields are shown before save; confirm writes the right table and logs the right activity

## 5. Assumptions and gaps in the source
- **Enum values** aren't given in the guide (only field names). The status, priority, source, role and task status values here are my choices. "Onboarding completed" maps to `status='onboarded'`, because the guide asks for that KPI but has no field for it.
- **"Needs follow-up"** = open lead with no activity for 7+ days, or no open task. The guide doesn't define it.
- **Risk Alert placement:** the guide's paste-in prompt says "home page", but its own test steps say Lead Detail. Here it's on Lead Detail, with a roll-up card on the dashboard.
- **"Repeated follow-up without response"** needs outbound and inbound events, so `email_sent`, `call_logged`, `meeting_held` and `inbound_reply` were added to `activity_type`.
- **Additions** (marked `[+]` in the SQL): `deal_value_usd`, `status_changed_at`, `created_via`/`origin`, `custom_fields` (for vertical-specific fields), `tasks.reason`, and `ai_suggestions.payload/question/model`.
- **Out of scope in the guide, so not built here:** multi-tenancy (`workspace_id` plus row-level security), auth roles and permissions, email/WhatsApp sending, pipelines per vertical, imports. They belong in the next layer.
- The UI map uses class names from the CRM Design Kit (`components.css`) built earlier.
