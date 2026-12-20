-- ============================================================================
-- AI CRM Lite: data primitives (Postgres 15+: Neon, Supabase, RDS)
-- Derived from "Prompts To Build AI CRM (MVP)" (Lovable prompt guide):
--   6 core tables, 5 relationships, 10 backend actions and 1 business rule.
-- Additions beyond the guide are marked  -- [+]  and listed in README.
-- ============================================================================

-- gen_random_uuid() is built in from Postgres 13+

-- ---------- Enums (the guide names these fields; the values are our choices) ----------
create type user_role       as enum ('admin', 'manager', 'rep');
create type lead_status     as enum ('new', 'contacted', 'qualified', 'proposal', 'negotiation',
                                     'won', 'onboarding', 'onboarded', 'lost');
create type lead_priority   as enum ('low', 'medium', 'high');
create type lead_source     as enum ('website', 'referral', 'outbound', 'event', 'partner', 'ads', 'import', 'other');
create type task_status     as enum ('open', 'in_progress', 'done', 'cancelled');
create type record_origin   as enum ('manual', 'ai', 'voice', 'import', 'system');            -- [+] drives activity typing
create type suggestion_type as enum ('ask_crm', 'follow_up', 'next_best_action', 'task_generator', 'risk_alert');

-- ---------- 1. users ----------
create table users (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  email       text not null unique,
  role        user_role not null default 'rep',
  created_at  timestamptz not null default now()                                           -- [+]
);

-- ---------- 2. leads ----------
create table leads (
  id                 uuid primary key default gen_random_uuid(),
  full_name          text not null,
  company_name       text,
  email              text,
  phone              text,
  source             lead_source not null default 'other',
  status             lead_status not null default 'new',
  priority           lead_priority not null default 'medium',
  owner_user_id      uuid references users(id) on delete set null,
  created_at         timestamptz not null default now(),
  -- [+] additions
  deal_value_usd     numeric(14,2),                     -- guide: "use USD for monetary values"
  status_changed_at  timestamptz not null default now(),-- feeds the "unclear status progression" risk signal
  created_via        record_origin not null default 'manual',
  custom_fields      jsonb not null default '{}'::jsonb,-- vertical-specific fields without migrations
  updated_at         timestamptz not null default now()
);
create index leads_owner_idx  on leads(owner_user_id);
create index leads_status_idx on leads(status);
create index leads_search_idx on leads using gin (to_tsvector('simple',
  coalesce(full_name,'') || ' ' || coalesce(company_name,'') || ' ' || coalesce(email,'')));

-- ---------- 3. lead_notes ----------
create table lead_notes (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references leads(id) on delete cascade,
  note_text   text not null,
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  origin      record_origin not null default 'manual'                                       -- [+]
);
create index lead_notes_lead_idx on lead_notes(lead_id, created_at desc);

-- ---------- 4. tasks ----------
create table tasks (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid not null references leads(id) on delete cascade,
  task_title   text not null,
  due_date     date,
  status       task_status not null default 'open',
  assigned_to  uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),                                          -- [+]
  origin       record_origin not null default 'manual',                                     -- [+]
  reason       text                                                                         -- [+] AI task "short reason"
);
create index tasks_lead_idx on tasks(lead_id);
create index tasks_open_idx on tasks(status, due_date) where status in ('open','in_progress');

-- ---------- 5. ai_suggestions ----------
create table ai_suggestions (
  id               uuid primary key default gen_random_uuid(),
  lead_id          uuid not null references leads(id) on delete cascade,
  suggestion_type  suggestion_type not null,
  content          text not null,                -- human-readable render (what the Copy button copies)
  created_at       timestamptz not null default now(),
  -- [+] additions
  payload          jsonb,                        -- structured output that matches the feature's Zod schema
  question         text,                         -- ask_crm only
  model            text,
  created_by       uuid references users(id) on delete set null
);
create index ai_suggestions_lead_idx on ai_suggestions(lead_id, suggestion_type, created_at desc);

-- ---------- 6. activities (append-only timeline) ----------
create table activities (
  id             uuid primary key default gen_random_uuid(),
  lead_id        uuid not null references leads(id) on delete cascade,
  activity_type  text not null check (activity_type in (
                   'lead_created', 'lead_updated', 'status_changed',
                   'note_added', 'task_created', 'task_completed',
                   'task_created_from_ai',                                   -- guide, prompt 7
                   'lead_created_by_voice', 'lead_updated_by_voice',         -- guide, prompt 9
                   'note_added_by_voice', 'task_created_by_voice',
                   'email_sent', 'call_logged', 'meeting_held',              -- [+] for risk signals
                   'inbound_reply')),                                        -- [+]
  description    text not null,
  created_at     timestamptz not null default now(),
  actor_user_id  uuid references users(id) on delete set null,               -- [+]
  meta           jsonb not null default '{}'::jsonb                          -- [+]
);
create index activities_lead_idx on activities(lead_id, created_at desc);

-- ============================================================================
-- Business rules as triggers, so the UI, AI and voice paths can't skip them
-- ============================================================================

-- Rule (guide): a new lead note automatically creates an activity.
create or replace function trg_note_activity() returns trigger language plpgsql as $$
begin
  insert into activities(lead_id, activity_type, description, actor_user_id, meta, created_at)
  values (new.lead_id,
          case when new.origin = 'voice' then 'note_added_by_voice' else 'note_added' end,
          'Note added: ' || left(new.note_text, 140),
          new.created_by, jsonb_build_object('note_id', new.id), new.created_at);
  return new;
end $$;
create trigger note_activity after insert on lead_notes
  for each row execute function trg_note_activity();

-- [+] Every task creation logs an activity typed by origin (manual, ai or voice).
create or replace function trg_task_activity() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into activities(lead_id, activity_type, description, actor_user_id, meta, created_at)
    values (new.lead_id,
            case new.origin when 'ai' then 'task_created_from_ai'
                            when 'voice' then 'task_created_by_voice'
                            else 'task_created' end,
            'Task created: ' || new.task_title || coalesce(' (due ' || new.due_date || ')', ''),
            new.assigned_to, jsonb_build_object('task_id', new.id), new.created_at);
  elsif tg_op = 'UPDATE' and new.status = 'done' and old.status <> 'done' then
    insert into activities(lead_id, activity_type, description, actor_user_id, meta)
    values (new.lead_id, 'task_completed', 'Task completed: ' || new.task_title,
            new.assigned_to, jsonb_build_object('task_id', new.id));
  end if;
  return new;
end $$;
create trigger task_activity after insert or update of status on tasks
  for each row execute function trg_task_activity();

-- [+] Lead creation and status changes log activities and stamp status_changed_at.
create or replace function trg_lead_before() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.status_changed_at := now();
  end if;
  return new;
end $$;
create trigger lead_before before update on leads
  for each row execute function trg_lead_before();

create or replace function trg_lead_activity() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into activities(lead_id, activity_type, description, actor_user_id, created_at)
    values (new.id,
            case when new.created_via = 'voice' then 'lead_created_by_voice' else 'lead_created' end,
            'Lead created: ' || new.full_name || coalesce(' · ' || new.company_name, ''),
            new.owner_user_id, new.created_at);
  elsif new.status is distinct from old.status then
    insert into activities(lead_id, activity_type, description, actor_user_id, meta)
    values (new.id,
            case when current_setting('crm.origin', true) = 'voice' then 'lead_updated_by_voice' else 'status_changed' end,
            'Status: ' || old.status || ' → ' || new.status, new.owner_user_id,
            jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  return new;
end $$;
create trigger lead_activity after insert or update on leads
  for each row execute function trg_lead_activity();
-- Voice path: run `set local crm.origin = 'voice';` in the same transaction as the update.

-- ============================================================================
-- Read primitives: dashboard KPIs, risk signals and AI grounding context
-- ============================================================================

-- Deterministic risk signals (prompt 8 names these signals, so compute them instead of letting the LLM guess)
create or replace view v_lead_signals_base as
select
  l.id as lead_id,
  l.status not in ('lost','onboarded')                                         as is_open,
  coalesce(extract(day from now() - max(a.created_at))::int, 9999)             as days_since_last_activity,
  extract(day from now() - l.status_changed_at)::int                           as days_in_status,
  count(distinct t.id) filter (where t.status in ('open','in_progress'))       as open_tasks,
  count(distinct t.id) filter (where t.status in ('open','in_progress') and t.due_date < current_date) as overdue_tasks,
  count(distinct a.id) filter (where a.activity_type in ('email_sent','call_logged')
                                 and a.created_at > coalesce((select max(created_at) from activities r
                                        where r.lead_id = l.id and r.activity_type = 'inbound_reply'), l.created_at)) as outreach_since_last_reply,
  (l.status in ('won','onboarding'))                                           as onboarding_incomplete
from leads l
left join activities a on a.lead_id = l.id
left join tasks t on t.lead_id = l.id
group by l.id;

create or replace view v_lead_signals as
select s.*,
  array_remove(array[
    case when s.is_open and s.days_since_last_activity >= 14 then 'no_recent_activity' end,
    case when s.is_open and s.open_tasks = 0                then 'no_next_step' end,
    case when s.is_open and s.days_in_status >= 30          then 'stalled_status' end,
    case when s.outreach_since_last_reply >= 3              then 'repeated_follow_up_no_response' end,
    case when s.onboarding_incomplete                       then 'onboarding_incomplete' end,
    case when s.overdue_tasks > 0                           then 'overdue_tasks' end
  ], null) as risk_signals,
  case
    when s.is_open = false then 'low'
    when (s.days_since_last_activity >= 21 or s.outreach_since_last_reply >= 3) and s.open_tasks = 0 then 'high'
    when s.days_since_last_activity >= 14 or s.open_tasks = 0 or s.overdue_tasks > 0 or s.days_in_status >= 30 then 'medium'
    else 'low'
  end as heuristic_risk
from v_lead_signals_base s;

-- Dashboard KPIs (prompts 1 and 3). The "needs follow-up" definition is an assumption: open lead,
-- and either no activity for 7+ days or no open task.
create or replace view v_dashboard_kpis as
select
  (select count(*) from leads)                                                      as total_leads,
  (select count(*) from leads where priority = 'high' and status not in ('lost','onboarded')) as high_priority_leads,
  (select count(*) from v_lead_signals_base s
     where s.is_open and (s.days_since_last_activity >= 7 or s.open_tasks = 0))     as leads_needing_follow_up,
  (select count(*) from leads where status = 'onboarded')                           as completed_onboarding,
  (select count(*) from tasks where status in ('open','in_progress'))               as open_tasks,
  (select count(*) from tasks where status in ('open','in_progress') and due_date < current_date) as overdue_tasks,
  (select coalesce(sum(deal_value_usd),0) from leads where status not in ('lost'))  as pipeline_value_usd;

-- Recent activity feed (dashboard)
create or replace view v_recent_activity as
select a.*, l.full_name, l.company_name, u.name as actor_name
from activities a
join leads l on l.id = a.lead_id
left join users u on u.id = a.actor_user_id
order by a.created_at desc;

-- THE grounding primitive: one call builds the full evidence pack every AI feature reads.
-- AI features must only read from this, which is how the guide's "use only CRM data" rule is enforced.
create or replace function get_lead_context(p_lead_id uuid, p_limit int default 20)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'lead', (select to_jsonb(l) - 'custom_fields' || jsonb_build_object(
                'owner', (select jsonb_build_object('id',u.id,'name',u.name,'email',u.email) from users u where u.id = l.owner_user_id),
                'custom_fields', l.custom_fields)
             from leads l where l.id = p_lead_id),
    'signals', (select to_jsonb(s) from v_lead_signals s where s.lead_id = p_lead_id),
    'notes', coalesce((select jsonb_agg(n order by n.created_at desc) from
              (select id, note_text, created_at from lead_notes where lead_id = p_lead_id order by created_at desc limit p_limit) n), '[]'),
    'tasks', coalesce((select jsonb_agg(t order by t.due_date nulls last) from
              (select id, task_title, due_date, status, origin from tasks where lead_id = p_lead_id order by created_at desc limit p_limit) t), '[]'),
    'activities', coalesce((select jsonb_agg(a order by a.created_at desc) from
              (select activity_type, description, created_at from activities where lead_id = p_lead_id order by created_at desc limit p_limit) a), '[]'),
    'previous_ai', coalesce((select jsonb_agg(s order by s.created_at desc) from
              (select suggestion_type, content, created_at from ai_suggestions where lead_id = p_lead_id order by created_at desc limit 5) s), '[]'),
    'generated_at', now()
  );
$$;
