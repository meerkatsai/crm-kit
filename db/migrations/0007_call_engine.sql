-- The voice agent each onboarding call used, so Meerkats staff can compare them.
-- Null: the voice service's default at the time. Staff can pick one per call; customers can't.

alter table crm.onboarding_sessions add column engine text
  check (engine in ('openai_realtime', 'claude_sarvam', 'claude_deepgram'));

-- The staff functions now return it too.
drop function crm.staff_onboarding_sessions(int);
drop function crm.staff_onboarding_session(uuid);

create function crm.staff_onboarding_sessions(p_limit int default 200)
returns table (
  id uuid, org_id uuid, org_name text, person text, email text, phone text, status text,
  engine text, call_attempts int, call_error text, sections text[], turns int,
  created_at timestamptz, call_started_at timestamptz, call_ended_at timestamptz, applied_at timestamptz
)
language sql stable security definer set search_path = crm, pg_temp as $$
  select s.id, s.org_id, o.name, u.name, u.email, s.phone, s.status,
    s.engine, s.call_attempts, s.call_error, array(select jsonb_object_keys(s.draft) order by 1), jsonb_array_length(s.transcript),
    s.created_at, s.call_started_at, s.call_ended_at, s.applied_at
  from crm.onboarding_sessions s
  join crm.organizations o on o.id = s.org_id
  join crm.users u on u.org_id = s.org_id and u.id = s.user_id
  order by s.created_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 500)
$$;

create function crm.staff_onboarding_session(p_id uuid)
returns table (
  id uuid, org_id uuid, org_name text, person text, email text, phone text, status text,
  engine text, call_attempts int, call_error text, profile jsonb, draft jsonb, transcript jsonb,
  created_at timestamptz, call_started_at timestamptz, call_ended_at timestamptz, applied_at timestamptz
)
language sql stable security definer set search_path = crm, pg_temp as $$
  select s.id, s.org_id, o.name, u.name, u.email, s.phone, s.status,
    s.engine, s.call_attempts, s.call_error, s.profile, s.draft, s.transcript,
    s.created_at, s.call_started_at, s.call_ended_at, s.applied_at
  from crm.onboarding_sessions s
  join crm.organizations o on o.id = s.org_id
  join crm.users u on u.org_id = s.org_id and u.id = s.user_id
  where s.id = p_id
$$;

revoke execute on function crm.staff_onboarding_sessions(int) from public;
revoke execute on function crm.staff_onboarding_session(uuid) from public;
grant execute on function crm.staff_onboarding_sessions(int) to crm_app;
grant execute on function crm.staff_onboarding_session(uuid) to crm_app;
