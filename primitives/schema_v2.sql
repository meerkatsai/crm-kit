-- ============================================================================
-- AI CRM primitives v2: complex B2B + field sales core, and settings/admin
-- Runs AFTER schema.sql (v1). Additive: every v1 table, trigger and view keeps working.
--
-- Part A  Tenancy, people, access   organizations, users+, invitations, roles, permissions,
--                                    org policy ceilings, record shares, visibility functions
-- Part B  Sales model                companies, sites, assets (installed base), contacts, deals, pipelines/stages, buying committee,
--                                    deal team, mutual plan, trials, ERP refs, taxonomies, custom field defs,
--                                    products, quotes, territories
-- Part C  Field + communication      visits (geo check-in), meetings, messages, reminders, attachments
-- Part D  Intelligence               signals, memories, playbooks, vocabulary, knowledge sources,
--                                    org + user AI context, meeting brief rules
-- Part E  Automation + governance    AI agents, automations + runs, approvals (Human Command), audit log
-- Part F  Settings + platform        notification matrix, user prefs, connected accounts, integrations,
--                                    external ids (2-way sync), API tokens / MCP clients, imports, billing
-- Part G  v1 upgrades                notes/tasks/activities attach to deals, companies and contacts;
--                                    lead conversion; deal grounding pack; read models
--
-- Conventions
--   * org_id on every tenant table, defaulting to the session setting crm.org_id (set per request).
--   * archived_at = soft delete; merged_into_id = dedupe lineage. Nothing user-facing hard-deletes.
--   * Money: numeric(14,2) + currency (ISO 4217). Reporting converts with fx_rates.
--   * custom_fields jsonb on companies, contacts and deals, governed by custom_field_defs.
--   * Secrets never live in these tables: tokens store a hash, OAuth credentials a vault reference.
-- ============================================================================

create or replace function current_org() returns uuid language sql stable as
$$ select nullif(current_setting('crm.org_id', true), '')::uuid $$;
create or replace function current_app_user() returns uuid language sql stable as
$$ select nullif(current_setting('crm.user_id', true), '')::uuid $$;

-- ============================================================================
-- Part A. Tenancy, people and access
-- ============================================================================
create table organizations (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null,
  industry              text,
  default_currency      char(3) not null default 'USD',
  timezone              text not null default 'UTC',
  notetaker_bot_name    text,                                   -- name the meeting bot joins under
  price_change_reason_required boolean not null default true,   -- off-list price on a deal needs a reason
  discount_approval_pct numeric(5,2) not null default 10,        -- above this, a quote needs approval
  deal_map_enabled      boolean not null default false,
  created_at            timestamptz not null default now()
);

-- Domains whose conversations stay internal unless a customer is on them
create table org_domains (
  org_id   uuid not null references organizations(id) on delete cascade,
  domain   text not null,
  is_own   boolean not null default false,
  primary key (org_id, domain)
);
-- Shared inboxes the AI reads (and may reply from) without turning mail into deals
create table shared_inboxes (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null default current_org() references organizations(id) on delete cascade,
  address       text not null,
  track_deals   boolean not null default false,
  unique (org_id, address)
);

create type member_status as enum ('invited', 'active', 'suspended', 'removed');

-- Roles are data, not an enum, so admins can create their own
create table roles (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null default current_org() references organizations(id) on delete cascade,
  key          text not null,                -- owner | admin | manager | member | custom slug
  name         text not null,
  description  text,
  color        text,
  is_system    boolean not null default false,  -- system roles can't be deleted
  unique (org_id, key)
);

alter table users
  add column org_id             uuid references organizations(id) on delete cascade,
  add column role_id            uuid references roles(id) on delete set null,
  add column first_name         text,
  add column last_name          text,
  add column name_pronunciation text,
  add column phone              text,
  add column timezone           text,
  add column locale             text not null default 'en',
  add column call_language      text not null default 'en',
  add column title              text,
  add column manager_id         uuid references users(id) on delete set null,  -- org chart
  add column status             member_status not null default 'active',
  add column email_signature    text,
  add column avatar_url         text,
  add column last_seen_at       timestamptz;
create index users_org_idx on users(org_id);
create index users_manager_idx on users(manager_id);
-- users.role (v1 enum) stays as a coarse label; role_id is authoritative for permissions.

create table invitations (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null default current_org() references organizations(id) on delete cascade,
  email        text not null,
  role_id      uuid references roles(id) on delete set null,
  manager_id   uuid references users(id) on delete set null,
  invited_by   uuid references users(id) on delete set null,
  token_hash   text not null,
  expires_at   timestamptz not null default now() + interval '14 days',
  accepted_at  timestamptz,
  created_at   timestamptz not null default now()
);

-- Permission catalog (global). Groups mirror a settings screen: data access, deals, contacts...
create table permissions (
  key          text primary key,           -- e.g. 'deals.edit'
  group_key    text not null,              -- e.g. 'deals'
  label        text not null,
  description  text,
  sensitive    boolean not null default false  -- may be routed to approval by org policy
);
create table role_permissions (
  role_id   uuid not null references roles(id) on delete cascade,
  perm_key  text not null references permissions(key) on delete cascade,
  primary key (role_id, perm_key)
);
-- Organization policy = a ceiling over every role: allow leaves the role in control,
-- approve sends the action to Human Command, deny blocks it for everyone.
create type policy_effect as enum ('allow', 'approve', 'deny');
create table org_policies (
  org_id    uuid not null default current_org() references organizations(id) on delete cascade,
  perm_key  text not null references permissions(key) on delete cascade,
  effect    policy_effect not null default 'allow',
  applies_to_agents boolean not null default true,   -- AI agents and API tokens obey the same ceiling
  primary key (org_id, perm_key)
);

-- Explicit sharing of one record with a user (beyond owner / team / view-all)
create type share_access as enum ('read', 'edit');
create table record_shares (
  object_type  text not null check (object_type in ('company','contact','deal','lead')),
  object_id    uuid not null,
  user_id      uuid not null references users(id) on delete cascade,
  access       share_access not null default 'read',
  shared_by    uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (object_type, object_id, user_id)
);

-- Effective decision for one user and one permission: role grant first, then the org ceiling.
create or replace function permission_effect(p_user uuid, p_perm text) returns policy_effect
language sql stable as $$
  select case
    when not exists (select 1 from users u join role_permissions rp on rp.role_id = u.role_id
                     where u.id = p_user and u.status = 'active' and rp.perm_key = p_perm) then 'deny'::policy_effect
    else coalesce((select op.effect from org_policies op join users u on u.org_id = op.org_id
                   where u.id = p_user and op.perm_key = p_perm), 'allow'::policy_effect)
  end
$$;

-- Everyone below a manager in the org chart (recursive)
create or replace function reports_of(p_manager uuid) returns table(user_id uuid)
language sql stable as $$
  with recursive r(id) as (
    select id from users where manager_id = p_manager
    union
    select u.id from users u join r on u.manager_id = r.id
  ) select id from r
$$;

-- Row visibility: own, shared, my team's (if allowed), or everything (if allowed)
create or replace function can_see(p_user uuid, p_owner uuid, p_object_type text, p_object_id uuid)
returns boolean language sql stable as $$
  select p_owner = p_user
      or permission_effect(p_user, 'data.view_all') = 'allow'
      or (permission_effect(p_user, 'data.team') = 'allow' and p_owner in (select user_id from reports_of(p_user)))
      or exists (select 1 from record_shares s where s.object_type = p_object_type
                 and s.object_id = p_object_id and s.user_id = p_user)
$$;

-- ============================================================================
-- Part B. Sales model
-- ============================================================================
create table sectors (
  id      uuid primary key default gen_random_uuid(),
  org_id  uuid not null default current_org() references organizations(id) on delete cascade,
  name    text not null,
  merged_into_id uuid references sectors(id),
  unique (org_id, name)
);
-- How a company relates to you: customer, prospect, partner, distributor, competitor...
create table company_classifications (
  org_id  uuid not null default current_org() references organizations(id) on delete cascade,
  key     text not null,
  label   text not null,
  briefing_rule jsonb not null default '{}'::jsonb,   -- e.g. skip briefs for vendors
  primary key (org_id, key)
);
-- Stakeholder roles a contact can hold on a deal: champion, economic_buyer, blocker...
create table contact_roles (
  org_id  uuid not null default current_org() references organizations(id) on delete cascade,
  key     text not null,
  label   text not null,
  required_for_stage int,      -- coverage rule: must be mapped before this stage order
  primary key (org_id, key)
);

create table territories (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  name        text not null,
  kind        text not null default 'geo' check (kind in ('geo','account_list','vertical','named')),
  definition  jsonb not null default '{}'::jsonb,   -- GeoJSON polygon, pin codes, city list or rules
  parent_id   uuid references territories(id) on delete set null,
  archived_at timestamptz,
  refreshed_at timestamptz
);
create table territory_members (
  territory_id uuid not null references territories(id) on delete cascade,
  user_id      uuid not null references users(id) on delete cascade,
  is_primary   boolean not null default true,
  primary key (territory_id, user_id)
);

create table companies (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null default current_org() references organizations(id) on delete cascade,
  name            text not null,
  domain          text,
  classification  text not null default 'prospect',
  sector_id       uuid references sectors(id) on delete set null,
  parent_company_id uuid references companies(id) on delete set null,   -- group / plant hierarchy
  territory_id    uuid references territories(id) on delete set null,
  owner_user_id   uuid references users(id) on delete set null,
  employee_band   text,
  annual_revenue  numeric(16,2),
  phone           text,
  address         jsonb not null default '{}'::jsonb,    -- line1, city, region, postcode, country
  lat             double precision,
  lng             double precision,
  linkedin_url    text,
  custom_fields   jsonb not null default '{}'::jsonb,
  created_via     record_origin not null default 'manual',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  archived_at     timestamptz,
  merged_into_id  uuid references companies(id),
  foreign key (org_id, classification) references company_classifications(org_id, key)
);
create unique index companies_domain_uq on companies(org_id, lower(domain)) where domain is not null and archived_at is null;
create index companies_owner_idx on companies(owner_user_id);
create index companies_search_idx on companies using gin (to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(domain,'')));

create table contacts (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null default current_org() references organizations(id) on delete cascade,
  company_id      uuid references companies(id) on delete set null,
  first_name      text,
  last_name       text,
  full_name       text generated always as (trim(coalesce(first_name,'') || ' ' || coalesce(last_name,''))) stored,
  title           text,
  department      text,
  seniority       text check (seniority in ('c_level','vp','director','manager','individual','other')),
  email           text,
  phone           text,
  mobile          text,
  whatsapp        text,
  linkedin_url    text,
  preferred_channel text check (preferred_channel in ('email','phone','whatsapp','in_person','linkedin')),
  owner_user_id   uuid references users(id) on delete set null,
  do_not_contact  boolean not null default false,
  consent         jsonb not null default '{}'::jsonb,   -- per channel: {email:{status,at,source}}
  last_contacted_at timestamptz,
  custom_fields   jsonb not null default '{}'::jsonb,
  created_via     record_origin not null default 'manual',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  archived_at     timestamptz,
  merged_into_id  uuid references contacts(id)
);
create unique index contacts_email_uq on contacts(org_id, lower(email)) where email is not null and archived_at is null;
create index contacts_company_idx on contacts(company_id);
create index contacts_search_idx on contacts using gin (to_tsvector('simple',
  coalesce(first_name,'') || ' ' || coalesce(last_name,'') || ' ' || coalesce(email,'') || ' ' || coalesce(title,'')));

-- Sites: the plants, branches and stores a field rep actually drives to
create table sites (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  company_id  uuid not null references companies(id) on delete cascade,
  name        text not null,
  site_type   text not null default 'plant' check (site_type in ('hq','plant','branch','store','warehouse','clinic','other')),
  address     jsonb not null default '{}'::jsonb,
  lat         double precision,
  lng         double precision,
  geofence_m  int not null default 300,
  visit_tier  text check (visit_tier in ('A','B','C')),      -- drives visit frequency
  visit_every_days int,
  territory_id uuid references territories(id) on delete set null,
  archived_at timestamptz
);
create index sites_company_idx on sites(company_id);
-- Installed base: what the customer runs today (ours or a competitor's)
create table assets (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null default current_org() references organizations(id) on delete cascade,
  company_id    uuid not null references companies(id) on delete cascade,
  site_id       uuid references sites(id) on delete set null,
  product_id    uuid,                                       -- products(id) when it is ours
  make_model    text not null,
  is_competitor boolean not null default false,
  installed_on  date,
  condition     text check (condition in ('good','fair','poor','end_of_life','unknown')) default 'unknown',
  stated_plans  text,                                       -- "replace in FY27", heard on a visit
  last_seen_at  timestamptz
);

create type stage_kind as enum ('open', 'won', 'lost');
create table pipelines (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  name        text not null,
  description text,
  is_default  boolean not null default false,
  archived_at timestamptz
);
create table pipeline_stages (
  id            uuid primary key default gen_random_uuid(),
  pipeline_id   uuid not null references pipelines(id) on delete cascade,
  name          text not null,
  sort_order    int not null,
  kind          stage_kind not null default 'open',
  probability   numeric(5,2) not null default 0,       -- for weighted pipeline
  rotting_days  int,                                   -- no activity for N days = stale
  -- Stage gate: what must be true to ENTER this stage. Checked by check_stage_gate().
  -- {"required_fields":["amount","close_date"],"required_contact_roles":["champion"],
  --  "require_next_step":true,"require_approved_quote":false}
  gate          jsonb not null default '{}'::jsonb,
  unique (pipeline_id, sort_order)
);

create table deals (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null default current_org() references organizations(id) on delete cascade,
  name            text not null,
  company_id      uuid references companies(id) on delete set null,
  pipeline_id     uuid not null references pipelines(id),
  stage_id        uuid not null references pipeline_stages(id),
  owner_user_id   uuid references users(id) on delete set null,
  amount          numeric(14,2),
  currency        char(3) not null default 'USD',
  close_date      date,
  probability_override numeric(5,2),
  forecast_category text check (forecast_category in ('pipeline','best_case','commit','closed','omitted')),
  next_step       text,
  next_step_due   date,
  health_score    int check (health_score between 0 and 100),
  health_reasons  jsonb not null default '[]'::jsonb,
  sector_id       uuid references sectors(id) on delete set null,
  source          lead_source,
  source_lead_id  uuid references leads(id) on delete set null,   -- lead -> deal conversion lineage
  lost_reason     text,
  competitors     text[] not null default '{}',
  stage_changed_at timestamptz not null default now(),
  closed_at       timestamptz,
  custom_fields   jsonb not null default '{}'::jsonb,
  created_via     record_origin not null default 'manual',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  archived_at     timestamptz,
  merged_into_id  uuid references deals(id)
);
create index deals_owner_idx on deals(owner_user_id) where archived_at is null;
create index deals_stage_idx on deals(pipeline_id, stage_id) where archived_at is null;
create index deals_company_idx on deals(company_id);

-- Buying committee: which contacts sit on the deal, in what role, and where they stand
create table deal_contacts (
  deal_id     uuid not null references deals(id) on delete cascade,
  contact_id  uuid not null references contacts(id) on delete cascade,
  role_key    text,                            -- contact_roles.key
  influence   text check (influence in ('low','medium','high')),
  stance      text check (stance in ('supporter','neutral','skeptic','blocker','unknown')) default 'unknown',
  is_primary  boolean not null default false,
  last_engaged_at timestamptz,
  notes       text,
  primary key (deal_id, contact_id)
);
-- Deal team: everyone on our side (owner, SE, manager, partner rep)
create table deal_members (
  deal_id  uuid not null references deals(id) on delete cascade,
  user_id  uuid not null references users(id) on delete cascade,
  role     text not null default 'member' check (role in ('owner','member','sales_engineer','manager','partner','viewer')),
  primary key (deal_id, user_id)
);
-- Mutual action plan: dated steps both sides agreed to
create table deal_plan_steps (
  id          uuid primary key default gen_random_uuid(),
  deal_id     uuid not null references deals(id) on delete cascade,
  title       text not null,
  owner_side  text not null default 'us' check (owner_side in ('us','customer','joint')),
  owner_contact_id uuid references contacts(id) on delete set null,
  owner_user_id uuid references users(id) on delete set null,
  due_date    date,
  done_at     timestamptz,
  sort_order  int not null default 0
);
-- Samples, trials and pilots with agreed success criteria
create table deal_trials (
  id               uuid primary key default gen_random_uuid(),
  deal_id          uuid not null references deals(id) on delete cascade,
  kind             text not null default 'sample' check (kind in ('sample','trial','pilot','poc')),
  items            jsonb not null default '[]'::jsonb,   -- [{product_id, description, qty}]
  shipped_at       timestamptz,
  starts_on        date,
  ends_on          date,
  success_criteria jsonb not null default '[]'::jsonb,   -- [{criterion, target, result, met}]
  result           text check (result in ('pending','passed','failed','extended')) default 'pending',
  signoffs         jsonb not null default '[]'::jsonb    -- [{contact_id, signed_at}]
);
-- Orders and invoices live in the ERP; the CRM keeps a read-only reference
create table erp_refs (
  id          uuid primary key default gen_random_uuid(),
  deal_id     uuid references deals(id) on delete set null,
  company_id  uuid references companies(id) on delete set null,
  kind        text not null check (kind in ('sales_order','invoice','delivery','payment')),
  erp_system  text not null,
  erp_id      text not null,
  status      text,
  amount      numeric(14,2),
  currency    char(3),
  doc_date    date,
  due_date    date,
  synced_at   timestamptz not null default now(),
  unique (erp_system, kind, erp_id)
);
create table deal_stage_history (
  id          uuid primary key default gen_random_uuid(),
  deal_id     uuid not null references deals(id) on delete cascade,
  from_stage  uuid references pipeline_stages(id),
  to_stage    uuid not null references pipeline_stages(id),
  amount      numeric(14,2),
  changed_by  uuid references users(id) on delete set null,
  origin      record_origin not null default 'manual',
  changed_at  timestamptz not null default now()
);

create table custom_field_defs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  object_type text not null check (object_type in ('company','contact','deal','lead','visit')),
  key         text not null,
  label       text not null,
  field_type  text not null check (field_type in ('text','long_text','number','currency','date','boolean',
                                                  'select','multi_select','user','url','email','phone')),
  options     jsonb not null default '[]'::jsonb,
  required    boolean not null default false,
  show_on     text[] not null default '{create,edit,detail}',
  sort_order  int not null default 0,
  archived_at timestamptz,
  unique (org_id, object_type, key)
);

create table products (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  sku         text,
  name        text not null,
  category    text,
  description text,
  unit        text not null default 'unit',
  archived_at timestamptz,
  unique (org_id, sku)
);
create table product_prices (
  product_id  uuid not null references products(id) on delete cascade,
  currency    char(3) not null,
  list_price  numeric(14,2) not null,
  min_price   numeric(14,2),            -- floor before approval is required
  primary key (product_id, currency)
);
create table quotes (
  id            uuid primary key default gen_random_uuid(),
  deal_id       uuid not null references deals(id) on delete cascade,
  version       int not null default 1,
  status        text not null default 'draft' check (status in ('draft','pending_approval','approved','sent','accepted','rejected','expired')),
  currency      char(3) not null,
  valid_until   date,
  terms         text,
  approval_id   uuid,                                      -- approvals(id), set when routed
  created_by    uuid references users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (deal_id, version)
);
create table quote_lines (
  id                  uuid primary key default gen_random_uuid(),
  quote_id            uuid not null references quotes(id) on delete cascade,
  product_id          uuid references products(id) on delete set null,
  description         text not null,
  quantity            numeric(12,2) not null default 1,
  list_price          numeric(14,2) not null,
  unit_price          numeric(14,2) not null,
  price_change_reason text,
  sort_order          int not null default 0
);
-- Rule: a price away from list needs a reason when the org requires it
create or replace function trg_quote_line_reason() returns trigger language plpgsql as $$
begin
  if new.unit_price <> new.list_price and coalesce(trim(new.price_change_reason),'') = '' and
     (select o.price_change_reason_required from quotes q join deals d on d.id = q.deal_id
        join organizations o on o.id = d.org_id where q.id = new.quote_id) then
    raise exception 'price_change_reason required when unit price differs from list price';
  end if;
  return new;
end $$;
create trigger quote_line_reason before insert or update on quote_lines
  for each row execute function trg_quote_line_reason();

create table fx_rates (
  currency   char(3) not null,
  to_currency char(3) not null,
  rate       numeric(18,8) not null,
  as_of      date not null,
  primary key (currency, to_currency, as_of)
);

-- ============================================================================
-- Part C. Field work and communication
-- ============================================================================
create table meetings (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null default current_org() references organizations(id) on delete cascade,
  title           text not null,
  starts_at       timestamptz not null,
  ends_at         timestamptz,
  location        text,
  mode            text not null default 'video' check (mode in ('in_person','video','phone')),
  is_external     boolean not null default true,
  status          text not null default 'scheduled' check (status in ('scheduled','moved','cancelled','held','no_show')),
  deal_id         uuid references deals(id) on delete set null,
  company_id      uuid references companies(id) on delete set null,
  organizer_id    uuid references users(id) on delete set null,
  calendar_event_id text,
  notetaker_status text check (notetaker_status in ('none','scheduled','joined','recorded','failed')) default 'none',
  recording_url   text,
  transcript      text,
  transcript_language text,
  audio_deleted_at timestamptz,                 -- retention: audio goes, transcript stays
  summary         jsonb,                         -- AI: summary, objections, next steps, signals
  created_at      timestamptz not null default now()
);
create table meeting_attendees (
  meeting_id  uuid not null references meetings(id) on delete cascade,
  contact_id  uuid references contacts(id) on delete cascade,
  user_id     uuid references users(id) on delete cascade,
  email       text,
  response    text check (response in ('accepted','declined','tentative','none')) default 'none',
  recording_consent text check (recording_consent in ('granted','declined','not_asked')) default 'not_asked',
  consent_at  timestamptz,
  check (contact_id is not null or user_id is not null or email is not null)
);

create table visits (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null default current_org() references organizations(id) on delete cascade,
  user_id       uuid not null references users(id) on delete cascade,
  company_id    uuid references companies(id) on delete set null,
  site_id       uuid references sites(id) on delete set null,
  deal_id       uuid references deals(id) on delete set null,
  meeting_id    uuid references meetings(id) on delete set null,
  site_label    text,                             -- free text when no site record exists
  objective     text,
  planned_at    timestamptz,
  route_order   int,
  status        text not null default 'planned' check (status in ('planned','checked_in','completed','skipped','cancelled')),
  check_in_at   timestamptz,
  check_in_lat  double precision,
  check_in_lng  double precision,
  check_in_accuracy_m numeric,
  distance_from_site_m numeric,                   -- geofence evidence, computed by the app
  check_out_at  timestamptz,
  outcome       text,
  debrief       jsonb,                            -- structured debrief: met, learned, next step, photos
  custom_fields jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index visits_user_day_idx on visits(user_id, planned_at);

-- One table for every channel. Threads group email and chat; calls carry duration and recording.
create table messages (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null default current_org() references organizations(id) on delete cascade,
  channel       text not null check (channel in ('email','whatsapp','sms','call','linkedin','chat')),
  direction     text not null check (direction in ('inbound','outbound')),
  thread_key    text,
  external_id   text,
  from_address  text,
  to_addresses  text[] not null default '{}',
  subject       text,
  body_text     text,
  status        text not null default 'sent' check (status in ('draft','pending_approval','scheduled','sent','delivered','read','failed','received')),
  duration_s    int,
  call_purpose  text check (call_purpose in ('onboarding','briefing','check_in','debrief','prospecting','follow_up','ad_hoc')),
  transcript    text,
  contact_id    uuid references contacts(id) on delete set null,
  company_id    uuid references companies(id) on delete set null,
  deal_id       uuid references deals(id) on delete set null,
  user_id       uuid references users(id) on delete set null,
  is_internal   boolean not null default false,   -- only org_domains on the thread
  occurred_at   timestamptz not null default now(),
  unique (org_id, channel, external_id)
);
create index messages_deal_idx on messages(deal_id, occurred_at desc);
create index messages_contact_idx on messages(contact_id, occurred_at desc);

create table reminders (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  created_by  uuid references users(id) on delete set null,
  text        text not null,
  remind_at   timestamptz not null,
  channels    text[] not null default '{in_app}',   -- in_app, email, phone_call, sms, slack, teams
  object_type text check (object_type in ('company','contact','deal','lead','visit')),
  object_id   uuid,
  status      text not null default 'scheduled' check (status in ('scheduled','sent','cancelled','snoozed')),
  created_at  timestamptz not null default now()
);

create table attachments (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  object_type text not null check (object_type in ('company','contact','deal','lead','visit','meeting','quote','message')),
  object_id   uuid not null,
  file_name   text not null,
  mime_type   text,
  size_bytes  bigint,
  storage_key text not null,                     -- object storage key, not the bytes
  source      text not null default 'upload' check (source in ('upload','camera','drive','dropbox','email')),
  uploaded_by uuid references users(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- ============================================================================
-- Part D. Intelligence
-- ============================================================================
create table signals (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null default current_org() references organizations(id) on delete cascade,
  signal_type  text not null,       -- funding, hiring, expansion, leadership_change, champion_left, competitor_mentioned, went_quiet...
  severity     text not null default 'info' check (severity in ('info','watch','critical')),
  title        text not null,
  detail       text,
  source       text not null,       -- web, email, meeting, crm_rule, news
  source_url   text,
  company_id   uuid references companies(id) on delete cascade,
  deal_id      uuid references deals(id) on delete cascade,
  contact_id   uuid references contacts(id) on delete cascade,
  detected_at  timestamptz not null default now(),
  dismissed_at timestamptz,
  dismissed_by uuid references users(id) on delete set null
);
create index signals_open_idx on signals(org_id, detected_at desc) where dismissed_at is null;

-- What the AI has learned. Private memories belong to one user; business memories are shared.
create table memories (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  scope       text not null check (scope in ('private','business')),
  owner_user_id uuid references users(id) on delete cascade,
  subject_type text check (subject_type in ('user','company','contact','deal','org')),
  subject_id  uuid,
  content     text not null,
  source      text not null default 'chat',   -- chat, call, meeting, email, manual
  excluded    boolean not null default false, -- an admin excluded this observation
  created_at  timestamptz not null default now(),
  check (scope = 'business' or owner_user_id is not null)
);
-- How the team (or one person) wants work done; the AI follows these
create table playbooks (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  scope       text not null check (scope in ('personal','team')),
  owner_user_id uuid references users(id) on delete cascade,
  title       text not null,
  instructions text not null,
  applies_to  text[] not null default '{}',   -- stages, meeting types, products
  enabled     boolean not null default true,
  created_at  timestamptz not null default now()
);
-- Names the voice assistant must hear correctly (people, plants, products)
create table hearing_vocabulary (
  id        uuid primary key default gen_random_uuid(),
  org_id    uuid not null default current_org() references organizations(id) on delete cascade,
  term      text not null,
  sounds_like text[] not null default '{}',
  object_type text, object_id uuid,
  shared    boolean not null default true,
  disabled  boolean not null default false,
  unique (org_id, term)
);
create table knowledge_sources (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  kind        text not null check (kind in ('upload','drive','dropbox','url','slack','notion')),
  name        text not null,
  location    text,
  role_ids    uuid[] not null default '{}',   -- empty = everyone
  sync_status text not null default 'pending',
  last_synced_at timestamptz
);

-- Org-level context every AI feature reads
create table org_ai_context (
  org_id            uuid primary key references organizations(id) on delete cascade,
  offering          text,                     -- public: what you sell
  icp               text,
  customer_segments text[] not null default '{}',
  target_geography  text[] not null default '{}',
  competitors       text[] not null default '{}',
  internal_notes    text,                     -- never shown to customers
  updated_at        timestamptz not null default now()
);
-- User-level context: role, workflow, territory and signal preferences
create table user_ai_context (
  user_id           uuid primary key references users(id) on delete cascade,
  role_title        text,
  function          text,
  responsibilities  text[] not null default '{}',
  priorities        text[] not null default '{}',
  tools             text[] not null default '{}',
  territory_text    text,
  city text, region text, country text,
  competitors       text[] not null default '{}',
  industry_keywords text[] not null default '{}',
  excluded_companies text[] not null default '{}',
  excluded_regions  text[] not null default '{}',
  excluded_industries text[] not null default '{}',
  signal_types      text[] not null default '{funding,hiring,expansion,product_launch,partnership,leadership_change,regulatory,tech_migration,m_and_a,customer_growth}',
  learned           jsonb not null default '[]'::jsonb,   -- facts the assistant saved from calls, with source and date
  updated_at        timestamptz not null default now()
);
create table meeting_brief_rules (
  org_id        uuid primary key references organizations(id) on delete cascade,
  enabled       boolean not null default false,          -- off = brief every external meeting
  include_classifications text[] not null default '{customer,prospect}',
  min_deal_amount numeric(14,2),
  required_sections text[] not null default '{attendees,deal_status,open_risks,last_touch,agenda,ask}',
  notetaker_auto_join boolean not null default true,
  notetaker_internal  boolean not null default false,
  record_video        boolean not null default false,
  internal_action_items boolean not null default false
);

-- ============================================================================
-- Part E. Automation and governance
-- ============================================================================
create table ai_agents (
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  key         text not null,     -- lead_scoring, pre_meeting_prep, post_meeting_analysis, crm_update, insights, deep_research, morning_briefing
  enabled     boolean not null default true,
  autonomy    text not null default 'propose' check (autonomy in ('off','suggest','propose','act')),
  -- propose = writes go to approvals; act = writes run, subject to org_policies
  policy      jsonb not null default '{}'::jsonb,   -- thresholds, allowed actions, quiet hours
  primary key (org_id, key)
);

create table automations (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  name        text not null,
  trigger     jsonb not null,    -- {"type":"event","event":"deal.stage_changed","filter":{...}} | {"type":"schedule","cron":"0 9 * * 1-5"}
  conditions  jsonb not null default '[]'::jsonb,
  actions     jsonb not null,    -- [{"type":"create_task",...},{"type":"notify",...},{"type":"agent",...}]
  requires_approval boolean not null default false,
  enabled     boolean not null default false,
  version     int not null default 1,
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table automation_runs (
  id            uuid primary key default gen_random_uuid(),
  automation_id uuid not null references automations(id) on delete cascade,
  trigger_ref   jsonb,
  status        text not null check (status in ('running','succeeded','failed','skipped','awaiting_approval')),
  steps         jsonb not null default '[]'::jsonb,
  error         text,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz
);

-- Human Command: every staged action, from any actor, waits here
create table approvals (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null default current_org() references organizations(id) on delete cascade,
  action_type   text not null,       -- deal.set_stage, message.send, quote.approve_discount, contact.archive...
  perm_key      text references permissions(key),
  payload       jsonb not null,      -- exact arguments to execute
  edited_payload jsonb,              -- approver's edits, executed instead of payload
  summary       text not null,
  rationale     text,
  evidence      jsonb not null default '[]'::jsonb,
  confidence    numeric(4,3),
  proposed_by_type text not null check (proposed_by_type in ('user','agent','automation','token')),
  proposed_by_id   text,
  assignee_id   uuid references users(id) on delete set null,   -- usually the owner's manager
  object_type   text, object_id uuid,
  status        text not null default 'pending' check (status in ('pending','approved','rejected','expired','executed','failed')),
  decided_by    uuid references users(id) on delete set null,
  decided_at    timestamptz,
  decision_note text,
  expires_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index approvals_pending_idx on approvals(org_id, assignee_id) where status = 'pending';

-- Append-only audit trail of everything that changed data or acted externally
create table audit_log (
  id          bigint generated always as identity primary key,
  org_id      uuid not null,
  actor_type  text not null check (actor_type in ('user','agent','automation','token','integration','system')),
  actor_id    text,
  action      text not null,
  object_type text, object_id uuid,
  before      jsonb, after jsonb,
  approval_id uuid references approvals(id) on delete set null,
  confidence  numeric(4,3),
  outcome     text check (outcome in ('success','failure','reverted')),
  ip          inet,
  at          timestamptz not null default now()
);
create index audit_log_org_idx on audit_log(org_id, at desc);
create or replace function trg_audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'audit_log is append-only'; end $$;
create trigger audit_immutable before update or delete on audit_log
  for each row execute function trg_audit_immutable();

-- ============================================================================
-- Part F. Settings and platform
-- ============================================================================
-- Notification catalog x channel x timing. Org rows set member defaults; user rows override.
create table notification_types (
  key          text primary key,     -- morning_espresso, morning_briefing, pre_meeting_brief...
  label        text not null,
  description  text,
  channels     text[] not null,      -- channels this type supports
  default_timing jsonb not null default '{}'::jsonb
);
create table notification_prefs (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null default current_org() references organizations(id) on delete cascade,
  user_id    uuid references users(id) on delete cascade,   -- null = org default
  type_key   text not null references notification_types(key),
  channel    text not null check (channel in ('in_app','email','phone_call','sms','slack_dm','teams_dm')),
  enabled    boolean not null,
  timing     jsonb not null default '{}'::jsonb,           -- {"at":"09:15"} | {"minutes_before":60} | {"days":[1,2,3,4,5]}
  unique (org_id, user_id, type_key, channel)
);
create table notification_channel_routes (   -- shared Slack / Teams channels
  org_id     uuid not null default current_org() references organizations(id) on delete cascade,
  type_key   text not null references notification_types(key),
  provider   text not null check (provider in ('slack','teams')),
  channel_ref text not null,
  primary key (org_id, type_key, provider)
);
-- SMS needs explicit opt-in per user
create table sms_consent (
  user_id    uuid primary key references users(id) on delete cascade,
  phone      text not null,
  opted_in_at timestamptz not null default now(),
  opted_out_at timestamptz
);

create table user_preferences (
  user_id          uuid primary key references users(id) on delete cascade,
  nav_items        jsonb not null default '[]'::jsonb,   -- [{"key":"pipeline","visible":true,"mobile":true}]
  follow_voice_navigation boolean not null default true, -- open the page being discussed during a call
  default_pipeline_id uuid references pipelines(id) on delete set null,
  sidebar_collapsed boolean not null default false,
  theme            text not null default 'system'
);

-- Personal OAuth connections (mail, calendar, files, notes, LinkedIn, CRM)
create table connected_accounts (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null default current_org() references organizations(id) on delete cascade,
  user_id       uuid not null references users(id) on delete cascade,
  provider      text not null,      -- gmail, outlook, zoho_mail, google_drive, dropbox, linkedin, granola, fireflies, otter, hubspot, zoho_crm
  account_label text,
  scopes        text[] not null default '{}',
  credential_ref text not null,     -- vault key; never the token
  status        text not null default 'connected' check (status in ('connected','expired','revoked','error')),
  last_synced_at timestamptz,
  last_error    text,
  created_at    timestamptz not null default now(),
  unique (user_id, provider, account_label)
);
-- Org-wide integrations (Slack, CRM sync, badge scanner)
create table org_integrations (
  org_id        uuid not null default current_org() references organizations(id) on delete cascade,
  provider      text not null,      -- slack, teams, hubspot, zoho_crm, salesforce, trade_show_scanner
  mode          text not null default 'sync' check (mode in ('sync','live_read','notify')),
  sync_direction text check (sync_direction in ('inbound','outbound','both')),
  config        jsonb not null default '{}'::jsonb,   -- field mapping, pipelines to sync
  credential_ref text,
  status        text not null default 'connected',
  last_synced_at timestamptz,
  primary key (org_id, provider)
);
-- 2-way sync: one row per object per external system
create table external_ids (
  org_id      uuid not null,
  object_type text not null,
  object_id   uuid not null,
  provider    text not null,
  external_id text not null,
  synced_at   timestamptz not null default now(),
  etag        text,
  primary key (org_id, provider, object_type, external_id),
  unique (org_id, provider, object_type, object_id)
);

-- Personal access tokens and connected MCP / desktop AI clients
create table api_tokens (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  name        text not null,
  token_hash  text not null unique,
  prefix      text not null,               -- shown in UI to identify the token
  can_write   boolean not null default true,
  scopes      text[] not null default '{}',
  client_kind text not null default 'token' check (client_kind in ('token','mcp_oauth')),
  client_name text,                        -- Claude Desktop, Cursor...
  last_used_at timestamptz,
  expires_at  timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);

create table import_jobs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default current_org() references organizations(id) on delete cascade,
  created_by  uuid references users(id) on delete set null,
  source      text not null default 'file' check (source in ('file','hubspot','zoho_crm','salesforce','trade_show_scanner')),
  files       jsonb not null default '[]'::jsonb,   -- [{name, sheet, object_type, rows}]
  mapping     jsonb not null default '{}'::jsonb,   -- column -> field, per object
  dedupe_rule jsonb not null default '{"company":"domain","contact":"email"}'::jsonb,
  status      text not null default 'uploaded' check (status in ('uploaded','mapped','validating','ready','running','done','failed','rolled_back')),
  counts      jsonb not null default '{}'::jsonb,   -- created, updated, skipped, errors per object
  errors      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);

create table subscriptions (
  org_id        uuid primary key references organizations(id) on delete cascade,
  plan          text not null default 'trial',     -- trial, pro, enterprise
  interval      text check (interval in ('month','year','org_days')),
  seats         int not null default 1,
  status        text not null default 'trialing' check (status in ('trialing','active','past_due','cancelled')),
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  billing_customer_ref text                       -- payment provider id, never card data
);

-- ============================================================================
-- Part G. v1 upgrades: attach the timeline to the new objects
-- ============================================================================
alter table leads
  add column org_id uuid default current_org() references organizations(id) on delete cascade,
  add column converted_at timestamptz,
  add column converted_deal_id uuid references deals(id) on delete set null,
  add column converted_contact_id uuid references contacts(id) on delete set null,
  add column converted_company_id uuid references companies(id) on delete set null;

-- Notes, tasks, suggestions and activities can hang off a lead, deal, company or contact
alter table lead_notes  alter column lead_id drop not null,
  add column deal_id uuid references deals(id) on delete cascade,
  add column company_id uuid references companies(id) on delete cascade,
  add column contact_id uuid references contacts(id) on delete cascade,
  add constraint lead_notes_target check (num_nonnulls(lead_id, deal_id, company_id, contact_id) >= 1);
alter table tasks alter column lead_id drop not null,
  add column deal_id uuid references deals(id) on delete cascade,
  add column company_id uuid references companies(id) on delete cascade,
  add column contact_id uuid references contacts(id) on delete cascade,
  add column visit_id uuid references visits(id) on delete set null,
  add column priority lead_priority not null default 'medium',
  add constraint tasks_target check (num_nonnulls(lead_id, deal_id, company_id, contact_id) >= 1);
alter table ai_suggestions alter column lead_id drop not null,
  add column deal_id uuid references deals(id) on delete cascade;
alter table activities alter column lead_id drop not null,
  add column deal_id uuid references deals(id) on delete cascade,
  add column company_id uuid references companies(id) on delete cascade,
  add column contact_id uuid references contacts(id) on delete cascade,
  add column origin record_origin not null default 'manual';
alter table activities drop constraint activities_activity_type_check;
alter table activities add constraint activities_activity_type_check check (activity_type in (
  'lead_created','lead_updated','status_changed','note_added','task_created','task_completed',
  'task_created_from_ai','lead_created_by_voice','lead_updated_by_voice','note_added_by_voice','task_created_by_voice',
  'email_sent','call_logged','meeting_held','inbound_reply',
  -- v2
  'lead_converted','deal_created','stage_changed','deal_won','deal_lost','amount_changed',
  'contact_added_to_deal','visit_checked_in','visit_completed','meeting_scheduled','meeting_moved',
  'quote_created','quote_approved','approval_requested','approval_decided','signal_detected','whatsapp_sent'));
create index activities_deal_idx on activities(deal_id, created_at desc);

-- v1 note/task triggers now copy the deal link onto the activity
create or replace function trg_note_activity() returns trigger language plpgsql as $$
begin
  insert into activities(lead_id, deal_id, company_id, contact_id, activity_type, description, actor_user_id, meta, created_at, origin)
  values (new.lead_id, new.deal_id, new.company_id, new.contact_id,
          case when new.origin = 'voice' then 'note_added_by_voice' else 'note_added' end,
          'Note added: ' || left(new.note_text, 140),
          new.created_by, jsonb_build_object('note_id', new.id), new.created_at, new.origin);
  return new;
end $$;
create or replace function trg_task_activity() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into activities(lead_id, deal_id, company_id, contact_id, activity_type, description, actor_user_id, meta, created_at, origin)
    values (new.lead_id, new.deal_id, new.company_id, new.contact_id,
            case new.origin when 'ai' then 'task_created_from_ai' when 'voice' then 'task_created_by_voice' else 'task_created' end,
            'Task created: ' || new.task_title || coalesce(' (due ' || new.due_date || ')', ''),
            new.assigned_to, jsonb_build_object('task_id', new.id), new.created_at, new.origin);
  elsif tg_op = 'UPDATE' and new.status = 'done' and old.status <> 'done' then
    insert into activities(lead_id, deal_id, company_id, contact_id, activity_type, description, actor_user_id, meta)
    values (new.lead_id, new.deal_id, new.company_id, new.contact_id, 'task_completed', 'Task completed: ' || new.task_title,
            new.assigned_to, jsonb_build_object('task_id', new.id));
  end if;
  return new;
end $$;

-- Stage gate: returns the list of unmet requirements for moving a deal into a stage ([] = allowed)
create or replace function check_stage_gate(p_deal uuid, p_stage uuid) returns jsonb
language plpgsql stable as $$
declare g jsonb; d deals; missing jsonb := '[]'::jsonb; f text; r text;
begin
  select gate into g from pipeline_stages where id = p_stage;
  select * into d from deals where id = p_deal;
  for f in select jsonb_array_elements_text(coalesce(g->'required_fields','[]')) loop
    if (to_jsonb(d)->>f) is null and (d.custom_fields->>f) is null then
      missing := missing || jsonb_build_object('type','field','key',f);
    end if;
  end loop;
  for r in select jsonb_array_elements_text(coalesce(g->'required_contact_roles','[]')) loop
    if not exists (select 1 from deal_contacts where deal_id = p_deal and role_key = r) then
      missing := missing || jsonb_build_object('type','contact_role','key',r);
    end if;
  end loop;
  if coalesce((g->>'require_next_step')::boolean,false) and coalesce(trim(d.next_step),'') = '' then
    missing := missing || jsonb_build_object('type','next_step');
  end if;
  if coalesce((g->>'require_approved_quote')::boolean,false) and not exists
     (select 1 from quotes where deal_id = p_deal and status in ('approved','sent','accepted')) then
    missing := missing || jsonb_build_object('type','approved_quote');
  end if;
  return missing;
end $$;

-- Deal stage moves: enforce the gate (unless crm.skip_gate is set by an approved override),
-- stamp timestamps, write history and the timeline
create or replace function trg_deal_before() returns trigger language plpgsql as $$
declare k stage_kind; m jsonb;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then
    if (select pipeline_id from pipeline_stages where id = new.stage_id) <> new.pipeline_id then
      raise exception 'stage % is not in pipeline %', new.stage_id, new.pipeline_id;
    end if;
    if tg_op = 'UPDATE' and coalesce(current_setting('crm.skip_gate', true),'') <> 'on' then
      m := check_stage_gate(new.id, new.stage_id);
      if jsonb_array_length(m) > 0 then
        raise exception 'stage gate not met: %', m using errcode = 'check_violation';
      end if;
    end if;
    new.stage_changed_at := now();
    select kind into k from pipeline_stages where id = new.stage_id;
    new.closed_at := case when k = 'open' then null else now() end;
    if k = 'lost' and coalesce(trim(new.lost_reason),'') = '' then
      raise exception 'lost_reason required when a deal is lost';
    end if;
  end if;
  return new;
end $$;
create trigger deal_before before insert or update on deals
  for each row execute function trg_deal_before();

create or replace function trg_deal_after() returns trigger language plpgsql as $$
declare k stage_kind; nm text; o record_origin := coalesce(nullif(current_setting('crm.origin', true),'')::record_origin, new.created_via);
begin
  select kind, name into k, nm from pipeline_stages where id = new.stage_id;
  if tg_op = 'INSERT' then
    insert into deal_stage_history(deal_id, to_stage, amount, changed_by, origin) values (new.id, new.stage_id, new.amount, new.owner_user_id, o);
    insert into activities(deal_id, company_id, activity_type, description, actor_user_id, origin, created_at)
    values (new.id, new.company_id, 'deal_created', 'Deal created: ' || new.name || ' in ' || nm, new.owner_user_id, o, new.created_at);
  else
    if new.stage_id is distinct from old.stage_id then
      insert into deal_stage_history(deal_id, from_stage, to_stage, amount, changed_by, origin)
      values (new.id, old.stage_id, new.stage_id, new.amount, current_app_user(), o);
      insert into activities(deal_id, company_id, activity_type, description, actor_user_id, origin, meta)
      values (new.id, new.company_id,
              case k when 'won' then 'deal_won' when 'lost' then 'deal_lost' else 'stage_changed' end,
              'Stage: ' || (select name from pipeline_stages where id = old.stage_id) || ' → ' || nm,
              current_app_user(), o, jsonb_build_object('from', old.stage_id, 'to', new.stage_id));
    end if;
    if new.amount is distinct from old.amount then
      insert into activities(deal_id, company_id, activity_type, description, actor_user_id, origin, meta)
      values (new.id, new.company_id, 'amount_changed',
              'Amount: ' || coalesce(old.amount::text,'—') || ' → ' || coalesce(new.amount::text,'—') || ' ' || new.currency,
              current_app_user(), o, jsonb_build_object('from', old.amount, 'to', new.amount));
    end if;
  end if;
  return new;
end $$;
create trigger deal_after after insert or update on deals
  for each row execute function trg_deal_after();

create or replace function trg_visit_activity() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status and new.status in ('checked_in','completed') then
    insert into activities(deal_id, company_id, activity_type, description, actor_user_id, meta)
    values (new.deal_id, new.company_id,
            case new.status when 'checked_in' then 'visit_checked_in' else 'visit_completed' end,
            case new.status when 'checked_in' then 'Checked in' else 'Visit completed' end
              || coalesce(' at ' || new.site_label, '')
              || coalesce(' (' || round(new.distance_from_site_m) || ' m from site)', ''),
            new.user_id, jsonb_build_object('visit_id', new.id, 'lat', new.check_in_lat, 'lng', new.check_in_lng));
  end if;
  return new;
end $$;
create trigger visit_activity after update of status on visits
  for each row execute function trg_visit_activity();

create or replace function trg_message_activity() returns trigger language plpgsql as $$
begin
  if new.is_internal or new.status in ('draft','pending_approval','scheduled') then return new; end if;
  insert into activities(deal_id, company_id, contact_id, activity_type, description, actor_user_id, created_at, meta)
  values (new.deal_id, new.company_id, new.contact_id,
          case when new.direction = 'inbound' then 'inbound_reply'
               when new.channel = 'call' then 'call_logged'
               when new.channel = 'whatsapp' then 'whatsapp_sent'
               else 'email_sent' end,
          initcap(new.channel) || ' ' || new.direction || coalesce(': ' || left(coalesce(new.subject, new.body_text), 120), ''),
          new.user_id, new.occurred_at, jsonb_build_object('message_id', new.id));
  if new.contact_id is not null then
    update contacts set last_contacted_at = greatest(coalesce(last_contacted_at, new.occurred_at), new.occurred_at) where id = new.contact_id;
  end if;
  return new;
end $$;
create trigger message_activity after insert on messages
  for each row execute function trg_message_activity();

-- Lead conversion: one call creates (or reuses) the company and contact, opens the deal,
-- moves the lead's notes and open tasks across, and keeps lineage both ways.
create or replace function convert_lead(p_lead uuid, p_pipeline uuid default null, p_deal_name text default null)
returns jsonb language plpgsql as $$
declare l leads; co uuid; ct uuid; dl uuid; pl uuid; st uuid; fn text; ln text;
begin
  select * into l from leads where id = p_lead for update;
  if l.converted_at is not null then
    return jsonb_build_object('deal_id', l.converted_deal_id, 'contact_id', l.converted_contact_id, 'company_id', l.converted_company_id, 'already', true);
  end if;
  if l.company_name is not null then
    select id into co from companies where org_id = l.org_id and lower(name) = lower(l.company_name) and archived_at is null limit 1;
    if co is null then
      insert into companies(org_id, name, owner_user_id, created_via) values (l.org_id, l.company_name, l.owner_user_id, 'system') returning id into co;
    end if;
  end if;
  if l.email is not null then
    select id into ct from contacts where org_id = l.org_id and lower(email) = lower(l.email) and archived_at is null limit 1;
  end if;
  if ct is null then
    fn := split_part(l.full_name, ' ', 1); ln := nullif(substr(l.full_name, length(fn) + 2), '');
    insert into contacts(org_id, company_id, first_name, last_name, email, phone, owner_user_id, created_via)
    values (l.org_id, co, fn, ln, l.email, l.phone, l.owner_user_id, 'system') returning id into ct;
  end if;
  pl := coalesce(p_pipeline, (select id from pipelines where org_id = l.org_id and is_default and archived_at is null limit 1));
  select id into st from pipeline_stages where pipeline_id = pl and kind = 'open' order by sort_order limit 1;
  insert into deals(org_id, name, company_id, pipeline_id, stage_id, owner_user_id, amount, currency, source, source_lead_id, created_via)
  values (l.org_id, coalesce(p_deal_name, coalesce(l.company_name, l.full_name) || ' opportunity'), co, pl, st,
          l.owner_user_id, l.deal_value_usd, 'USD', l.source, l.id, 'system')
  returning id into dl;
  insert into deal_contacts(deal_id, contact_id, is_primary) values (dl, ct, true);
  update lead_notes set deal_id = dl where lead_id = p_lead;
  update tasks set deal_id = dl where lead_id = p_lead and status in ('open','in_progress');
  update leads set converted_at = now(), converted_deal_id = dl, converted_contact_id = ct, converted_company_id = co,
                   status = 'won' where id = p_lead;
  insert into activities(lead_id, deal_id, company_id, contact_id, activity_type, description, actor_user_id, origin)
  values (p_lead, dl, co, ct, 'lead_converted', 'Lead converted to deal', current_app_user(), 'system');
  return jsonb_build_object('deal_id', dl, 'contact_id', ct, 'company_id', co, 'already', false);
end $$;

-- ============================================================================
-- Read models
-- ============================================================================
-- Buying committee coverage per open deal: which required roles are mapped, who is engaged
create or replace view v_deal_coverage as
select d.id as deal_id, d.org_id,
  count(dc.contact_id)                                                         as contacts_on_deal,
  count(dc.contact_id) filter (where dc.last_engaged_at > now() - interval '30 days') as engaged_30d,
  array_agg(distinct dc.role_key) filter (where dc.role_key is not null)       as roles_mapped,
  array(select cr.key from contact_roles cr
        join pipeline_stages s on s.id = d.stage_id
        where cr.org_id = d.org_id and cr.required_for_stage is not null and cr.required_for_stage <= s.sort_order
          and not exists (select 1 from deal_contacts x where x.deal_id = d.id and x.role_key = cr.key)) as roles_missing,
  bool_or(dc.stance = 'blocker')                                               as has_blocker
from deals d left join deal_contacts dc on dc.deal_id = d.id
where d.archived_at is null
group by d.id;

-- Deterministic deal signals: the inputs to health score and risk alerts
create or replace view v_deal_signals as
select d.id as deal_id, d.org_id, d.owner_user_id, s.kind = 'open' as is_open,
  coalesce(extract(day from now() - (select max(created_at) from activities a where a.deal_id = d.id))::int, 9999) as days_since_last_activity,
  extract(day from now() - d.stage_changed_at)::int as days_in_stage,
  s.rotting_days,
  (d.close_date < current_date and s.kind = 'open') as close_date_passed,
  coalesce(trim(d.next_step),'') = '' as no_next_step,
  (select count(*) from tasks t where t.deal_id = d.id and t.status in ('open','in_progress') and t.due_date < current_date) as overdue_tasks,
  (select count(*) from signals g where g.deal_id = d.id and g.severity = 'critical' and g.dismissed_at is null) as critical_signals,
  c.roles_missing, c.has_blocker, c.engaged_30d,
  d.amount * coalesce(d.probability_override, s.probability) / 100 as weighted_amount
from deals d
join pipeline_stages s on s.id = d.stage_id
left join v_deal_coverage c on c.deal_id = d.id
where d.archived_at is null;

-- Grounding pack for deal-level AI features (same contract as get_lead_context)
create or replace function get_deal_context(p_deal uuid, p_limit int default 20)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'deal', (select to_jsonb(d) || jsonb_build_object('stage', s.name, 'stage_kind', s.kind, 'pipeline', p.name)
             from deals d join pipeline_stages s on s.id = d.stage_id join pipelines p on p.id = d.pipeline_id where d.id = p_deal),
    'company', (select to_jsonb(c) from companies c join deals d on d.company_id = c.id where d.id = p_deal),
    'buying_committee', coalesce((select jsonb_agg(jsonb_build_object('contact_id', ct.id, 'name', ct.full_name, 'title', ct.title,
                 'role', dc.role_key, 'stance', dc.stance, 'influence', dc.influence, 'last_engaged_at', dc.last_engaged_at))
               from deal_contacts dc join contacts ct on ct.id = dc.contact_id where dc.deal_id = p_deal), '[]'),
    'signals', (select to_jsonb(x) from v_deal_signals x where x.deal_id = p_deal),
    'plan', coalesce((select jsonb_agg(st order by st.sort_order) from deal_plan_steps st where st.deal_id = p_deal), '[]'),
    'quotes', coalesce((select jsonb_agg(jsonb_build_object('version', q.version, 'status', q.status, 'currency', q.currency,
                 'total', (select sum(quantity*unit_price) from quote_lines l where l.quote_id = q.id))) from quotes q where q.deal_id = p_deal), '[]'),
    'notes', coalesce((select jsonb_agg(n) from (select id, note_text, created_at from lead_notes where deal_id = p_deal order by created_at desc limit p_limit) n), '[]'),
    'tasks', coalesce((select jsonb_agg(t) from (select id, task_title, due_date, status, origin from tasks where deal_id = p_deal order by created_at desc limit p_limit) t), '[]'),
    'activities', coalesce((select jsonb_agg(a) from (select activity_type, description, created_at from activities where deal_id = p_deal order by created_at desc limit p_limit) a), '[]'),
    'visits', coalesce((select jsonb_agg(v) from (select planned_at, status, outcome, debrief from visits where deal_id = p_deal order by planned_at desc limit 5) v), '[]'),
    'open_signals', coalesce((select jsonb_agg(g) from (select signal_type, severity, title, detected_at from signals where deal_id = p_deal and dismissed_at is null order by detected_at desc limit 10) g), '[]'),
    'generated_at', now()
  )
$$;

-- Notification preference resolution: user override, else org default, else off
create or replace view v_effective_notification_prefs as
select u.id as user_id, nt.key as type_key, ch.channel,
  coalesce(up.enabled, op.enabled, false) and (ch.channel <> 'sms' or exists
    (select 1 from sms_consent sc where sc.user_id = u.id and sc.opted_out_at is null)) as enabled,
  coalesce(up.timing, op.timing, nt.default_timing) as timing
from users u
cross join notification_types nt
cross join lateral unnest(nt.channels) as ch(channel)
left join notification_prefs op on op.org_id = u.org_id and op.user_id is null and op.type_key = nt.key and op.channel = ch.channel
left join notification_prefs up on up.user_id = u.id and up.type_key = nt.key and up.channel = ch.channel;

-- ============================================================================
-- Row-level security (enable in production; the app sets crm.org_id and crm.user_id per request)
-- ============================================================================
do $$ declare t text; begin
  foreach t in array array['companies','sites','assets','contacts','deals','visits','meetings','messages','signals','memories',
                           'approvals','automations','reminders','attachments','api_tokens','import_jobs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I using (org_id = current_org())', t || '_tenant', t);
  end loop;
end $$;
-- Per-row visibility on the core objects (owner / team / shared / view-all)
create policy deals_visible on deals as restrictive using (current_app_user() is null or can_see(current_app_user(), owner_user_id, 'deal', id));
create policy contacts_visible on contacts as restrictive using (current_app_user() is null or can_see(current_app_user(), owner_user_id, 'contact', id));
create policy companies_visible on companies as restrictive using (current_app_user() is null or can_see(current_app_user(), owner_user_id, 'company', id));
create policy memories_private on memories as restrictive using (scope = 'business' or owner_user_id = current_app_user() or current_app_user() is null);
