-- Meerkats staff read onboarding calls across organizations, to check how Tayra's calls go.
--
-- Row-level security keeps every org's rows to itself, so these two functions run as their
-- definer. They only read, and only onboarding sessions with the org's name and the caller's
-- name and email: no other customer data. The API decides who is staff (STAFF_EMAILS, verified
-- emails only) and is the only caller; crm_app may execute them, no one else.

create function crm.staff_onboarding_sessions(p_limit int default 200)
returns table (
  id uuid, org_id uuid, org_name text, person text, email text, phone text, status text,
  call_attempts int, call_error text, sections text[], turns int,
  created_at timestamptz, call_started_at timestamptz, call_ended_at timestamptz, applied_at timestamptz
)
language sql stable security definer set search_path = crm, pg_temp as $$
  select s.id, s.org_id, o.name, u.name, u.email, s.phone, s.status,
    s.call_attempts, s.call_error, array(select jsonb_object_keys(s.draft) order by 1), jsonb_array_length(s.transcript),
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
  call_attempts int, call_error text, profile jsonb, draft jsonb, transcript jsonb,
  created_at timestamptz, call_started_at timestamptz, call_ended_at timestamptz, applied_at timestamptz
)
language sql stable security definer set search_path = crm, pg_temp as $$
  select s.id, s.org_id, o.name, u.name, u.email, s.phone, s.status,
    s.call_attempts, s.call_error, s.profile, s.draft, s.transcript,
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
