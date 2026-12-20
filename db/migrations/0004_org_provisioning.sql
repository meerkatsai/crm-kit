-- ============================================================================
-- 0004 Self-serve organizations: sign-up creates an org with everything it needs,
-- invitations add teammates, and a signed-in person can list the orgs they belong to.
--
-- These are the only functions that run as their owner (SECURITY DEFINER), because each
-- acts before an org is in the request context, where RLS would hide every row. Each one:
--   * pins search_path, is executable by crm_app only (never PUBLIC);
--   * touches only the org it creates or the identity it is given;
--   * leaves the new org and user in the caller's transaction context when it succeeds.
-- The API must pass identities it has verified (the Neon Auth token's sub and verified email).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Orgs a signed-in person belongs to, before one is chosen.
-- ---------------------------------------------------------------------------
create function crm.memberships_for(p_auth_user_id text)
returns table (org_id uuid, org_name text, user_id uuid, role_key text)
language sql stable security definer set search_path = crm, pg_temp as $$
  select o.id, o.name, u.id, r.key
  from crm.users u
  join crm.organizations o on o.id = u.org_id
  left join crm.roles r on r.id = u.role_id
  where u.auth_user_id = p_auth_user_id and u.status = 'active'
  order by o.name
$$;

-- ---------------------------------------------------------------------------
-- Creates an organization and its owner, with the defaults every org needs.
-- p_max_owned caps how many orgs one identity may own (abuse limit for self-serve sign-up).
-- ---------------------------------------------------------------------------
create function crm.provision_org(p_auth_user_id text, p_email text, p_user_name text, p_org_name text,
                                  p_max_owned int default 5)
returns uuid
language plpgsql volatile security definer set search_path = crm, pg_temp as $$
declare
  v_org uuid := gen_random_uuid();
  v_owner uuid; v_admin uuid; v_manager uuid; v_member uuid;
  v_user uuid; v_pipeline uuid; v_owned int;
begin
  if coalesce(trim(p_auth_user_id), '') = '' or coalesce(trim(p_email), '') = '' or coalesce(trim(p_org_name), '') = '' then
    raise exception 'provision_org: identity, email and organization name are required' using errcode = '22023';
  end if;

  -- One sign-up at a time per identity, so parallel requests can't slip past the cap.
  perform pg_advisory_xact_lock(hashtext('crm.provision_org:' || p_auth_user_id));
  select count(*) into v_owned
  from crm.users u join crm.roles r on r.id = u.role_id
  where u.auth_user_id = p_auth_user_id and r.key = 'owner' and u.status = 'active';
  if v_owned >= p_max_owned then
    raise exception 'provision_org: this account already owns % organizations', v_owned using errcode = '54000';
  end if;

  perform set_config('crm.org_id', v_org::text, true);   -- org_id defaults below resolve to the new org
  insert into crm.organizations (id, name) values (v_org, left(trim(p_org_name), 200));

  insert into crm.roles (key, name, description, color, is_system) values
    ('owner',   'Owner',   'Full control, including billing and roles', 'orange', true) returning id into v_owner;
  insert into crm.roles (key, name, description, color, is_system) values
    ('admin',   'Admin',   'Runs the workspace', 'teal', true) returning id into v_admin;
  insert into crm.roles (key, name, description, color, is_system) values
    ('manager', 'Manager', 'Leads a team, approves their actions', 'blue', true) returning id into v_manager;
  insert into crm.roles (key, name, description, color, is_system) values
    ('member',  'Rep',     'Works own accounts and deals', 'purple', true) returning id into v_member;
  insert into crm.role_permissions (role_id, perm_key) select v_owner, key from crm.permissions;
  insert into crm.role_permissions (role_id, perm_key) select v_admin, key from crm.permissions where key <> 'admin.billing';
  insert into crm.role_permissions (role_id, perm_key) select v_manager, key from crm.permissions
    where group_key <> 'administration' or key in ('admin.approve', 'admin.audit');
  insert into crm.role_permissions (role_id, perm_key) select v_member, key from crm.permissions
    where not sensitive or key in ('email.send', 'whatsapp.send', 'calendar.edit', 'linkedin.invite');

  -- Org ceilings: outbound email, discounts and exports go through Human Command.
  insert into crm.org_policies (perm_key, effect) select key, 'allow' from crm.permissions;
  update crm.org_policies set effect = 'approve' where perm_key in ('email.send', 'quotes.discount', 'contacts.export');

  insert into crm.users (name, email, role, role_id, auth_user_id, status)
  values (coalesce(nullif(trim(p_user_name), ''), split_part(p_email, '@', 1)), lower(trim(p_email)), 'admin', v_owner,
          p_auth_user_id, 'active')
  returning id into v_user;

  insert into crm.company_classifications (key, label) values
    ('prospect', 'Prospect'), ('customer', 'Customer'), ('partner', 'Partner'), ('distributor', 'Distributor'),
    ('vendor', 'Vendor'), ('competitor', 'Competitor'), ('investor', 'Investor'), ('internal', 'Internal'), ('unknown', 'Unknown');
  insert into crm.contact_roles (key, label, required_for_stage) values
    ('champion', 'Champion', 2), ('economic_buyer', 'Economic buyer', 3), ('decision_maker', 'Decision maker', null),
    ('technical_evaluator', 'Technical evaluator', null), ('end_user', 'End user', null), ('influencer', 'Influencer', null),
    ('gatekeeper', 'Gatekeeper', null), ('procurement', 'Procurement', 4), ('blocker', 'Blocker', null);

  insert into crm.pipelines (name, description, is_default) values ('New business', 'Complex B2B sale with stage gates', true)
  returning id into v_pipeline;
  insert into crm.pipeline_stages (pipeline_id, name, sort_order, kind, probability, rotting_days, gate) values
    (v_pipeline, 'Discovery',       1, 'open', 10, 14, '{}'),
    (v_pipeline, 'Solution & spec', 2, 'open', 25, 14, '{"required_contact_roles":["champion"],"require_next_step":true}'),
    (v_pipeline, 'Proposal',        3, 'open', 50, 10, '{"required_fields":["amount","close_date"],"required_contact_roles":["economic_buyer"]}'),
    (v_pipeline, 'Negotiation',     4, 'open', 75, 10, '{"require_approved_quote":true}'),
    (v_pipeline, 'Won',             5, 'won', 100, null, '{}'),
    (v_pipeline, 'Lost',            6, 'lost',  0, null, '{}');

  insert into crm.notification_prefs (type_key, channel, enabled, timing)
  select nt.key, ch, ch in ('email', 'slack_dm'), '{}'::jsonb
  from crm.notification_types nt, unnest(nt.channels) ch where ch <> 'sms';
  insert into crm.ai_agents (key, autonomy) values
    ('lead_scoring', 'act'), ('pre_meeting_prep', 'act'), ('post_meeting_analysis', 'act'), ('crm_update', 'propose'),
    ('insights', 'suggest'), ('deep_research', 'act'), ('morning_briefing', 'act');
  insert into crm.meeting_brief_rules (org_id) values (v_org);
  insert into crm.subscriptions (org_id, plan, seats, status, trial_ends_at)
  values (v_org, 'trial', 1, 'trialing', now() + interval '14 days');

  perform set_config('crm.user_id', v_user::text, true);
  return v_org;
end $$;

-- ---------------------------------------------------------------------------
-- Invitations. The API stores sha256(token) via crm_app under RLS (the inviter's org);
-- the invitee redeems the raw token after signing in with the invited, verified email.
-- ---------------------------------------------------------------------------
create function crm.accept_invitation(p_token_hash text, p_auth_user_id text, p_email text, p_user_name text)
returns uuid
language plpgsql volatile security definer set search_path = crm, pg_temp as $$
declare inv crm.invitations; v_user uuid;
begin
  select * into inv from crm.invitations
  where token_hash = p_token_hash and accepted_at is null and expires_at > now()
  for update;
  if not found then
    raise exception 'accept_invitation: invitation not found or expired' using errcode = 'P0002';
  end if;
  if lower(trim(inv.email)) <> lower(trim(p_email)) then
    raise exception 'accept_invitation: invitation was sent to a different email' using errcode = '42501';
  end if;

  perform set_config('crm.org_id', inv.org_id::text, true);
  select id into v_user from crm.users where org_id = inv.org_id and lower(email) = lower(trim(p_email));
  if v_user is null then
    insert into crm.users (name, email, role, role_id, manager_id, auth_user_id, status)
    values (coalesce(nullif(trim(p_user_name), ''), split_part(p_email, '@', 1)), lower(trim(p_email)), 'rep',
            inv.role_id, inv.manager_id, p_auth_user_id, 'active')
    returning id into v_user;
  else
    if exists (select 1 from crm.users where id = v_user and auth_user_id is not null and auth_user_id <> p_auth_user_id) then
      raise exception 'accept_invitation: this email is already linked to another account' using errcode = '42501';
    end if;
    update crm.users set auth_user_id = p_auth_user_id, status = 'active',
                         role_id = coalesce(inv.role_id, role_id), manager_id = coalesce(inv.manager_id, manager_id)
    where id = v_user;
  end if;
  update crm.invitations set accepted_at = now() where id = inv.id;

  perform set_config('crm.user_id', v_user::text, true);
  return inv.org_id;
end $$;

revoke execute on function crm.memberships_for(text), crm.provision_org(text, text, text, text, int),
                           crm.accept_invitation(text, text, text, text) from public;
grant execute on function crm.memberships_for(text), crm.provision_org(text, text, text, text, int),
                          crm.accept_invitation(text, text, text, text) to crm_app;

-- Invitations are looked up by token hash; each token is single-use and globally unique.
create unique index invitations_token_hash_key on crm.invitations (token_hash);
