-- Seed for v2: catalogs every org needs, plus a small B2B example on top of the v1 seed.
-- Run after schema.sql, seed.sql, schema_v2.sql.

-- ---------- Global catalogs ----------
insert into permissions (key, group_key, label, description, sensitive) values
  ('data.view_all',        'data_access', 'View all organization data', 'Every record, not just own, shared and team rows', true),
  ('data.team',            'data_access', 'Your team''s records', 'Records owned by people who report to you', false),
  ('deals.view',           'deals', 'View deals', 'Deals and pipeline summaries', false),
  ('deals.edit',           'deals', 'Edit deals', 'Create and update deals, stages and members', false),
  ('deals.archive',        'deals', 'Archive and merge deals', 'Archive deals and merge duplicates', true),
  ('pipelines.manage',     'deals', 'Manage pipelines', 'Create pipelines and edit stages and gates', true),
  ('forecast.edit',        'deals', 'Edit forecast', 'Set forecast category and commit', false),
  ('quotes.edit',          'quotes', 'Build quotes', 'Create quotes and line items', false),
  ('quotes.discount',      'quotes', 'Discount above threshold', 'Approve or apply discounts above the org threshold', true),
  ('products.view',        'products', 'View products', 'Catalog, prices and deal usage', false),
  ('products.manage',      'products', 'Manage products', 'Create, update and archive products and prices', true),
  ('companies.view',       'companies', 'View companies', null, false),
  ('companies.edit',       'companies', 'Edit companies', null, false),
  ('companies.delete',     'companies', 'Archive and delete companies', null, true),
  ('contacts.view',        'contacts', 'View contacts', null, false),
  ('contacts.edit',        'contacts', 'Edit contacts', null, false),
  ('contacts.archive',     'contacts', 'Archive contacts', null, true),
  ('contacts.export',      'contacts', 'Export contacts', 'Download contact lists', true),
  ('leads.view',           'leads', 'View leads', null, false),
  ('leads.edit',           'leads', 'Edit and convert leads', null, false),
  ('notes.view',           'notes_activities', 'View notes', null, false),
  ('notes.edit',           'notes_activities', 'Edit notes', null, false),
  ('notes.delete',         'notes_activities', 'Delete notes', null, true),
  ('activities.log',       'notes_activities', 'Log activities', 'Calls, meetings and touches', false),
  ('activities.delete',    'notes_activities', 'Delete activities', null, true),
  ('tasks.view',           'tasks_reminders', 'View tasks', null, false),
  ('tasks.edit',           'tasks_reminders', 'Edit tasks', null, false),
  ('tasks.delete',         'tasks_reminders', 'Delete tasks', null, false),
  ('reminders.manage',     'tasks_reminders', 'Manage reminders', 'Create and cancel own reminders', false),
  ('reminders.assign',     'tasks_reminders', 'Assign reminders', 'Create reminders for any member', false),
  ('reminders.team',       'tasks_reminders', 'Remind your team', 'Create reminders for your reports', false),
  ('visits.plan',          'field', 'Plan visits', 'Plan routes and visits', false),
  ('visits.checkin',       'field', 'Check in', 'Check in and debrief with location', false),
  ('visits.team',          'field', 'See team visits and locations', 'Managers see reports'' check-ins', true),
  ('email.view',           'email', 'View emails', 'Threads visible to the user', false),
  ('email.draft',          'email', 'Draft emails', null, false),
  ('email.send',           'email', 'Send emails', 'Send on the user''s behalf', true),
  ('whatsapp.send',        'messaging', 'Send WhatsApp', null, true),
  ('linkedin.lookup',      'linkedin', 'Look up people on LinkedIn', null, false),
  ('linkedin.invite',      'linkedin', 'Send LinkedIn invitations', null, true),
  ('calendar.view',        'calendar', 'View calendar', null, false),
  ('calendar.edit',        'calendar', 'Edit calendar', 'Schedule and cancel events', true),
  ('memories.recall',      'knowledge_ai', 'Recall memories', null, false),
  ('memories.save',        'knowledge_ai', 'Save memories', null, false),
  ('memories.view_all',    'knowledge_ai', 'View all business memories', 'Private memories stay private', false),
  ('memories.manage',      'knowledge_ai', 'Manage business memories', 'Edit, remove or exclude observations', true),
  ('knowledge.search',     'knowledge_ai', 'Search organization knowledge', null, false),
  ('knowledge.manage',     'knowledge_ai', 'Manage knowledge sources', 'Upload, sync, organize, restrict', true),
  ('briefings.manage',     'knowledge_ai', 'Manage briefings', 'Morning and pre-meeting brief rules', false),
  ('sources.read',         'knowledge_ai', 'Read connected sources', 'Drive, Dropbox and Slack via the AI', false),
  ('research.use',         'knowledge_ai', 'Use research', 'Web and people/company lookups', false),
  ('vocabulary.view',      'organization', 'View hearing vocabulary', null, false),
  ('vocabulary.teach',     'organization', 'Teach names', 'From records you can read', false),
  ('vocabulary.manage',    'organization', 'Manage hearing vocabulary', null, false),
  ('playbooks.view',       'organization', 'View playbooks', null, false),
  ('playbooks.personal',   'organization', 'Teach personal playbooks', null, false),
  ('playbooks.team',       'organization', 'Manage team playbooks', null, true),
  ('signals.view',         'organization', 'View signals', null, false),
  ('overview.view',        'organization', 'View overview', 'Dashboard, timeline and search', false),
  ('teammates.view',       'organization', 'View teammates', null, false),
  ('profile.manage',       'organization', 'Manage own profile', null, false),
  ('territories.view',     'territories', 'View territories', null, false),
  ('territories.edit_own', 'territories', 'Edit your territories', null, false),
  ('territories.manage',   'territories', 'Manage every territory', 'Assign, archive, refresh', true),
  ('automations.view',     'automation', 'View automations', null, false),
  ('automations.manage',   'automation', 'Manage automations', 'Create, enable and edit flows', true),
  ('agents.manage',        'automation', 'Configure AI agents', 'Autonomy and policies', true),
  ('admin.team',           'administration', 'Manage the team', 'Invite, remove, change roles, suspend', true),
  ('admin.roles',          'administration', 'Manage roles and policies', null, true),
  ('admin.org',            'administration', 'Manage organization', 'Settings, taxonomies, custom fields', true),
  ('admin.billing',        'administration', 'Manage billing', null, true),
  ('admin.integrations',   'administration', 'Manage integrations', 'Integrations, tokens and MCP', true),
  ('admin.import',         'administration', 'Import CRM data', null, true),
  ('admin.approve',        'administration', 'Approve staged actions', 'Human Command decisions', true),
  ('admin.audit',          'administration', 'View audit trail', null, true);

insert into notification_types (key, label, description, channels, default_timing) values
  ('morning_espresso',  'Morning Espresso', 'Account, competitor and market signals', '{email,phone_call,sms,slack_dm,teams_dm}', '{"at":"09:00","days":[1,2,3,4,5]}'),
  ('morning_briefing',  'Morning briefing', 'Today''s visits, deals and task focus', '{email,phone_call,sms,slack_dm,teams_dm}', '{"at":"09:00"}'),
  ('pre_meeting_brief', 'Pre-meeting brief', 'Context before external meetings', '{email,phone_call,sms,slack_dm,teams_dm}', '{"minutes_before":60,"phone_call":15,"sms":30}'),
  ('post_call_coach',   'Post-call coach', 'Coaching after transcripts are processed', '{email,slack_dm,teams_dm}', '{"when":"generated"}'),
  ('post_meeting_debrief','Post-meeting debrief', 'A call to capture the debrief after a meeting', '{phone_call}', '{"buffer_minutes":15}'),
  ('visit_debrief',     'Visit debrief', 'Prompt to debrief right after a field check-out', '{in_app,phone_call}', '{"when":"check_out"}'),
  ('deal_health_alert', 'Deal health alerts', 'Large health score drops', '{in_app,email,slack_dm,teams_dm}', '{"when":"generated"}'),
  ('critical_signal',   'Critical signal alerts', 'Champion risk, competitors, deals going quiet', '{in_app,email,slack_dm,teams_dm}', '{"when":"generated"}'),
  ('approval_request',  'Approval requests', 'Actions waiting in Human Command', '{in_app,email,slack_dm,teams_dm}', '{"when":"happens"}'),
  ('reminder',          'Scheduled reminders', 'Reminders you or your manager set', '{in_app,email,phone_call,sms,slack_dm,teams_dm}', '{"when":"due"}'),
  ('meeting_change',    'Meeting changes', 'A customer meeting today or tomorrow moved or cancelled', '{in_app,email,sms,slack_dm}', '{"when":"happens"}'),
  ('customer_reply',    'Customer replies', 'A customer replied to your email', '{in_app,email,slack_dm,teams_dm}', '{"when":"happens"}'),
  ('territory_news',    'Territory news', 'Best new company news in your territory, max once a day', '{in_app,email,slack_dm}', '{"at":"11:00","days":[1,2,3,4,5]}');

-- ---------- One organization ----------
insert into organizations (id, name, industry, default_currency, timezone, notetaker_bot_name)
values ('a0000000-0000-0000-0000-000000000001', 'Acme CRM Demo', 'B2B SaaS and services', 'USD', 'UTC', 'Tayra Notetaker');
select set_config('crm.org_id', 'a0000000-0000-0000-0000-000000000001', false);

insert into org_domains (org_id, domain, is_own) values (current_org(), 'acme-crm.io', true);

insert into roles (id, key, name, description, color, is_system) values
  ('b0000000-0000-0000-0000-000000000001', 'owner',   'Owner',   'Full control, including billing and roles', 'orange', true),
  ('b0000000-0000-0000-0000-000000000002', 'admin',   'Admin',   'Runs the workspace', 'teal', true),
  ('b0000000-0000-0000-0000-000000000003', 'manager', 'Manager', 'Leads a team, approves their actions', 'blue', true),
  ('b0000000-0000-0000-0000-000000000004', 'member',  'Rep',     'Works own accounts and deals', 'purple', true);
insert into role_permissions select 'b0000000-0000-0000-0000-000000000001', key from permissions;
insert into role_permissions select 'b0000000-0000-0000-0000-000000000002', key from permissions where key <> 'admin.billing';
insert into role_permissions select 'b0000000-0000-0000-0000-000000000003', key from permissions
  where group_key not in ('administration') or key in ('admin.approve','admin.audit');
insert into role_permissions select 'b0000000-0000-0000-0000-000000000004', key from permissions
  where not sensitive or key in ('email.send','whatsapp.send','calendar.edit','linkedin.invite');

-- Org ceilings: outbound email and discounts go through Human Command for everyone, agents included
insert into org_policies (perm_key, effect) select key, 'allow' from permissions;
update org_policies set effect = 'approve' where perm_key in ('email.send', 'quotes.discount', 'contacts.export');

update users set org_id = current_org(), status = 'active',
  role_id = case role when 'manager' then 'b0000000-0000-0000-0000-000000000003'::uuid else 'b0000000-0000-0000-0000-000000000004'::uuid end,
  timezone = 'Europe/London';
update users set manager_id = '00000000-0000-0000-0000-000000000001' where role = 'rep';
update leads set org_id = current_org();

insert into company_classifications (key, label) values
  ('prospect','Prospect'),('customer','Customer'),('partner','Partner'),('distributor','Distributor'),
  ('vendor','Vendor'),('competitor','Competitor'),('investor','Investor'),('internal','Internal'),('unknown','Unknown');
insert into contact_roles (key, label, required_for_stage) values
  ('champion','Champion', 2), ('economic_buyer','Economic buyer', 3), ('decision_maker','Decision maker', null),
  ('technical_evaluator','Technical evaluator', null), ('end_user','End user', null), ('influencer','Influencer', null),
  ('gatekeeper','Gatekeeper', null), ('procurement','Procurement', 4), ('blocker','Blocker', null);
insert into sectors (name) values ('Logistics'), ('Healthcare'), ('Retail'), ('Financial services');

insert into pipelines (id, name, description, is_default) values
  ('c0000000-0000-0000-0000-000000000001', 'New business', 'Complex B2B sale with stage gates', true);
insert into pipeline_stages (id, pipeline_id, name, sort_order, kind, probability, rotting_days, gate) values
  ('c1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Discovery',          1, 'open', 10, 14, '{}'),
  ('c1000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'Solution & spec',    2, 'open', 25, 14, '{"required_contact_roles":["champion"],"require_next_step":true}'),
  ('c1000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'Proposal',           3, 'open', 50, 10, '{"required_fields":["amount","close_date"],"required_contact_roles":["economic_buyer"]}'),
  ('c1000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', 'Negotiation',        4, 'open', 75, 10, '{"require_approved_quote":true}'),
  ('c1000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000001', 'Won',                5, 'won', 100, null, '{}'),
  ('c1000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-000000000001', 'Lost',               6, 'lost',  0, null, '{}');

insert into custom_field_defs (object_type, key, label, field_type, options, required) values
  ('deal', 'decision_process', 'Decision process', 'long_text', '[]', false),
  ('company', 'plant_count', 'Plants / sites', 'number', '[]', false),
  ('visit', 'visit_type', 'Visit type', 'select', '["first meeting","site survey","demo","review","service"]', true);

insert into products (id, sku, name, category) values
  ('d0000000-0000-0000-0000-000000000001', 'PLAT-ENT', 'Platform, enterprise tier', 'Subscription'),
  ('d0000000-0000-0000-0000-000000000002', 'SVC-ONB',  'Onboarding services', 'Services');
insert into product_prices (product_id, currency, list_price, min_price) values
  ('d0000000-0000-0000-0000-000000000001', 'USD', 60000, 52000),
  ('d0000000-0000-0000-0000-000000000002', 'USD', 8000, 6000);

insert into notification_prefs (type_key, channel, enabled, timing)
select nt.key, ch, ch in ('email','slack_dm') or (nt.key = 'post_meeting_debrief' and ch = 'phone_call'), '{}'::jsonb
from notification_types nt, unnest(nt.channels) ch where ch <> 'sms';

insert into ai_agents (key, autonomy) values
  ('lead_scoring','act'), ('pre_meeting_prep','act'), ('post_meeting_analysis','act'), ('crm_update','propose'),
  ('insights','suggest'), ('deep_research','act'), ('morning_briefing','act');
insert into org_ai_context (org_id, offering, icp, customer_segments, target_geography)
values (current_org(), 'Workflow software and onboarding services for operations teams',
        'Mid-market logistics, healthcare and retail firms with 200-5,000 staff', '{Logistics,Healthcare,Retail}', '{UK,EU,US,Singapore}');
insert into meeting_brief_rules (org_id) values (current_org());
insert into subscriptions (org_id, plan, interval, seats, status, trial_ends_at) values (current_org(), 'trial', null, 3, 'trialing', now() + interval '14 days');
