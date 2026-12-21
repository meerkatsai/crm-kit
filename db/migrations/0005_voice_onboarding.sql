-- 0005: voice onboarding.
--
-- A new organization is set up in one phone call with Tayra. Before the call, the "About you"
-- page fills in the company, the person's role and phone, and what follows from the country
-- (currency, time zone, number and date formats, working week). During the call the voice
-- service writes a draft setup; nothing in the CRM changes until an admin presses Apply.

-- ---------------------------------------------------------------------------
-- 1. What an organization knows about itself
-- ---------------------------------------------------------------------------
alter table crm.organizations
  add column country        char(2),                                   -- ISO 3166-1 alpha-2
  add column date_format    text not null default 'DD/MM/YYYY'
    check (date_format in ('DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD.MM.YYYY')),
  add column number_format  text not null default 'en-IN',            -- a locale tag for grouping and decimals
  add column working_days   smallint[] not null default '{1,2,3,4,5}' -- ISO weekdays, 1 = Monday
    check (working_days <@ '{1,2,3,4,5,6,7}'::smallint[] and cardinality(working_days) between 1 and 7),
  add column week_start     smallint not null default 1 check (week_start between 1 and 7),
  add column domain         text,                                     -- company email domain
  add column website        text,
  add column headquarters   jsonb not null default '{}'::jsonb,       -- city, region, country
  add column sales_regions  text[] not null default '{}',
  add column visit_label    text not null default 'Visit',            -- what reps call a customer visit
  add column team_size      text check (team_size in ('1', '2-10', '11-50', '51-200', '201+')),
  add column deals_enabled  boolean not null default true,            -- false: visits and accounts only, no pipeline
  add column onboarded_at   timestamptz;

alter table crm.organizations alter column default_currency set default 'INR';
alter table crm.organizations alter column timezone set default 'Asia/Kolkata';

-- The person's own settings: where they work from and when Tayra calls with the morning brief.
alter table crm.users
  add column city          text,
  add column briefing_time time;

-- A field can belong to some account types only (a doctor has a specialty; a chemist doesn't).
-- An account's type is its custom field account_type; empty here means every type.
alter table crm.custom_field_defs add column account_types text[] not null default '{}';

-- ---------------------------------------------------------------------------
-- 2. Onboarding sessions: the About-you answers, the call, and the draft setup
-- ---------------------------------------------------------------------------
create table crm.onboarding_sessions (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null default crm.current_org() references crm.organizations(id) on delete cascade,
  user_id         uuid not null,
  status          text not null default 'ready'
    check (status in ('ready', 'calling', 'in_call', 'review', 'applied', 'no_answer', 'failed', 'skipped')),
  profile         jsonb not null default '{}'::jsonb,   -- the About-you page and the website lookup
  draft           jsonb not null default '{}'::jsonb,   -- the setup Tayra is filling in
  transcript      jsonb not null default '[]'::jsonb,   -- [{role, text, at}]
  phone           text not null,                        -- E.164, the number Tayra calls
  consent_at      timestamptz,                          -- agreed to a recorded call (none: set up without one)
  call_token_hash text,                                 -- sha256 of the voice service's token for this call
  call_id         text,                                 -- the phone provider's call id
  call_attempts   int not null default 0,
  call_error      text,
  call_started_at timestamptz,
  call_ended_at   timestamptz,
  applied_at      timestamptz,
  applied_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, user_id) references crm.users(org_id, id) on delete cascade
);
create index onboarding_sessions_org_idx on crm.onboarding_sessions (org_id, created_at desc);
create unique index onboarding_sessions_token_key on crm.onboarding_sessions (call_token_hash) where call_token_hash is not null;

alter table crm.onboarding_sessions enable row level security;
alter table crm.onboarding_sessions force row level security;
create policy tenant_isolation on crm.onboarding_sessions as permissive for all
  using (org_id = (select crm.current_org()))
  with check (org_id = (select crm.current_org()));
grant select, insert, update, delete on crm.onboarding_sessions to crm_app;

-- ---------------------------------------------------------------------------
-- 3. The voice service acts for one call only
-- ---------------------------------------------------------------------------
-- The voice service holds a random token for the call it is on, never a user's session. This
-- returns the org and user that token speaks for, while the call can still be live (2 hours),
-- so the API can then work inside that org with row-level security as usual. After the call is
-- read back ('review') it may still report how the call ended, but the API refuses draft changes.
create function crm.onboarding_call_context(p_session uuid, p_token_hash text)
returns table (org_id uuid, user_id uuid, status text)
language sql stable security definer set search_path = crm, pg_temp as $$
  select s.org_id, s.user_id, s.status from crm.onboarding_sessions s
  where s.id = p_session and s.call_token_hash = p_token_hash
    and s.status in ('calling', 'in_call', 'review')
    and s.updated_at > now() - interval '2 hours'
$$;
revoke execute on function crm.onboarding_call_context(uuid, text) from public;
grant execute on function crm.onboarding_call_context(uuid, text) to crm_app;
