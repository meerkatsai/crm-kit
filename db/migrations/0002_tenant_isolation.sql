-- ============================================================================
-- 0002 Tenant isolation: one database, many organizations, no data crossing between them.
--
-- Runs after the base schema (0001: primitives/schema.sql + primitives/schema_v2.sql),
-- in schema crm, as the migration owner, inside one transaction (db/migrate.mjs does this).
--
-- What it guarantees, and what db/test/isolation.test.mjs checks on every run:
--   1. Every table that holds customer data has org_id NOT NULL (only the global catalogs
--      permissions, notification_types and fx_rates do not; organizations is the tenant root).
--   2. Row-level security is enabled AND forced on every one of them, with a policy that
--      checks org_id on reads and writes. No org in the request context means zero rows.
--   3. Every foreign key between two tenant tables includes org_id, so a row can never
--      point at another organization's row, even when written by a privileged role.
--   4. Per-record visibility (owner / team / shared / view-all) fails closed: no user in
--      the request context means no deals, contacts or companies.
--   5. Views run with the caller's rights (security_invoker), and every function pins its
--      search_path.
--   6. The app connects through role crm_app: no BYPASSRLS, owns nothing, can reach only
--      schema crm, read-only on the global catalogs, append-only on the audit log.
--
-- Request context (set by the API at the start of every transaction, never by the browser):
--   select crm.set_request_context(:org_id, :user_id);
-- Both settings are transaction-local, so they are safe behind Neon's pooled connections.
--
-- The column-level work below is driven by the catalog, so it covers every table in the
-- schema today and a new table that skips these rules fails the isolation tests.
-- ============================================================================

-- Tables with no tenant: global catalogs every org reads. organizations is handled apart.
create temp table _global (t text primary key) on commit drop;
insert into _global values ('permissions'), ('notification_types'), ('fx_rates'), ('organizations');

-- ---------------------------------------------------------------------------
-- 1. Runtime role
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'crm_app') then
    create role crm_app nologin nosuperuser nobypassrls nocreatedb nocreaterole noinherit;
  end if;
end $$;
-- The API logs in as its own LOGIN role that is granted crm_app (created per environment,
-- outside migrations, so no password ever lands in this repository).

-- ---------------------------------------------------------------------------
-- 2. org_id on every tenant table
-- ---------------------------------------------------------------------------
do $$ declare r record; begin
  for r in
    select c.relname from pg_class c
    where c.relnamespace = 'crm'::regnamespace and c.relkind = 'r'
      and c.relname not in (select t from _global)
      and not exists (select 1 from pg_attribute a
                      where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped)
  loop
    execute format('alter table crm.%I add column org_id uuid references crm.organizations(id) on delete cascade', r.relname);
  end loop;
end $$;

-- Backfill org_id from parent rows, following foreign keys until nothing changes
-- (quote_lines -> quotes -> deals needs two passes). Rows left without an org fail step 3.
do $$ declare r record; expr text; n bigint; total bigint; begin
  for pass in 1..8 loop
    total := 0;
    for r in
      select c.oid, c.relname from pg_class c
      where c.relnamespace = 'crm'::regnamespace and c.relkind = 'r' and c.relname not in (select t from _global)
    loop
      select string_agg(format('(select p.org_id from crm.%I p where p.%I = t.%I)', pl.relname, pa.attname, ca.attname), ', ')
        into expr
      from pg_constraint k
      join pg_class pl on pl.oid = k.confrelid
      join pg_attribute ca on ca.attrelid = k.conrelid and ca.attnum = k.conkey[1]
      join pg_attribute pa on pa.attrelid = k.confrelid and pa.attnum = k.confkey[1]
      where k.conrelid = r.oid and k.contype = 'f' and array_length(k.conkey, 1) = 1
        and ca.attname <> 'org_id' and pl.relname not in (select t from _global)
        and exists (select 1 from pg_attribute x where x.attrelid = pl.oid and x.attname = 'org_id' and not x.attisdropped);
      continue when expr is null;
      execute format('update crm.%I t set org_id = coalesce(%s) where t.org_id is null', r.relname, expr);
      get diagnostics n = row_count;
      total := total + n;
    end loop;
    exit when total = 0;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. org_id is required and defaults to the request's org
-- ---------------------------------------------------------------------------
do $$ declare r record; begin
  for r in
    select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id'
    where c.relnamespace = 'crm'::regnamespace and c.relkind = 'r' and c.relname not in (select t from _global)
  loop
    execute format('alter table crm.%I alter column org_id set default crm.current_org(), alter column org_id set not null', r.relname);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Uniqueness is per organization
-- ---------------------------------------------------------------------------
-- The same person can belong to several organizations, each with its own users row.
alter table crm.users drop constraint users_email_key,
                      add constraint users_org_email_key unique (org_id, email);
-- Two customers can use the same ERP and the same ERP ids.
alter table crm.erp_refs drop constraint erp_refs_erp_system_kind_erp_id_key,
                         add constraint erp_refs_org_kind_system_id_key unique (org_id, kind, erp_system, erp_id);
-- Link to the sign-in identity (Neon Auth user id, the token's sub). One row per org the person belongs to.
alter table crm.users add column auth_user_id text;
create unique index users_org_auth_user_key on crm.users (org_id, auth_user_id) where auth_user_id is not null;
create index users_auth_user_idx on crm.users (auth_user_id) where auth_user_id is not null;

-- ---------------------------------------------------------------------------
-- 5. Foreign keys between tenant tables carry org_id
-- ---------------------------------------------------------------------------
create temp table _fk on commit drop as
select con.conname, c.relname as child, p.relname as parent, ca.attname as col,
       con.confdeltype, con.confupdtype, con.condeferrable, con.condeferred
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_class p on p.oid = con.confrelid
join pg_attribute ca on ca.attrelid = con.conrelid and ca.attnum = con.conkey[1]
join pg_attribute pa on pa.attrelid = con.confrelid and pa.attnum = con.confkey[1]
where con.contype = 'f' and con.connamespace = 'crm'::regnamespace
  and array_length(con.conkey, 1) = 1 and pa.attname = 'id' and ca.attname <> 'org_id'
  and p.relname not in (select t from _global)
  and exists (select 1 from pg_attribute x where x.attrelid = c.oid and x.attname = 'org_id' and not x.attisdropped)
  and exists (select 1 from pg_attribute x where x.attrelid = p.oid and x.attname = 'org_id' and not x.attisdropped);

do $$ declare k record; on_delete text; on_update text; begin
  -- Each referenced table gets a unique (org_id, id) for the composite keys to point at.
  for k in select distinct parent from _fk loop
    if not exists (select 1 from pg_constraint where conname = k.parent || '_org_scope_key'
                   and connamespace = 'crm'::regnamespace) then
      execute format('alter table crm.%I add constraint %I unique (org_id, id)', k.parent, k.parent || '_org_scope_key');
    end if;
  end loop;

  for k in select * from _fk loop
    on_delete := case k.confdeltype
      when 'c' then 'cascade'
      when 'n' then format('set null (%I)', k.col)      -- null the reference, never org_id
      when 'd' then format('set default (%I)', k.col)
      when 'r' then 'restrict'
      else 'no action' end;
    on_update := case k.confupdtype when 'c' then 'cascade' when 'r' then 'restrict' else 'no action' end;
    execute format('alter table crm.%I drop constraint %I', k.child, k.conname);
    execute format('alter table crm.%I add constraint %I foreign key (org_id, %I) references crm.%I (org_id, id) on delete %s on update %s %s',
                   k.child, k.conname, k.col, k.parent, on_delete, on_update,
                   case when k.condeferrable then 'deferrable initially ' || case when k.condeferred then 'deferred' else 'immediate' end else '' end);
  end loop;
end $$;

-- An index led by org_id on every tenant table, so the policy filter stays cheap as orgs grow.
do $$ declare r record; begin
  for r in
    select c.relname from pg_class c
    where c.relnamespace = 'crm'::regnamespace and c.relkind = 'r' and c.relname not in (select t from _global)
      and not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
                      where i.indrelid = c.oid and a.attname = 'org_id')
  loop
    execute format('create index %I on crm.%I (org_id)', r.relname || '_org_idx', r.relname);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Row-level security, enabled and forced everywhere
-- ---------------------------------------------------------------------------
-- (select crm.current_org()) is evaluated once per statement, not once per row.
do $$ declare r record; p record; begin
  for r in
    select c.relname from pg_class c
    where c.relnamespace = 'crm'::regnamespace and c.relkind = 'r' and c.relname not in (select t from _global)
  loop
    execute format('alter table crm.%I enable row level security', r.relname);
    execute format('alter table crm.%I force row level security', r.relname);
    for p in select policyname from pg_policies where schemaname = 'crm' and tablename = r.relname and permissive = 'PERMISSIVE' loop
      execute format('drop policy %I on crm.%I', p.policyname, r.relname);
    end loop;
    execute format('create policy tenant_isolation on crm.%I as permissive for all
                      using (org_id = (select crm.current_org()))
                      with check (org_id = (select crm.current_org()))', r.relname);
  end loop;
end $$;

alter table crm.organizations enable row level security;
alter table crm.organizations force row level security;
create policy tenant_isolation on crm.organizations as permissive for all
  using (id = (select crm.current_org()))
  with check (id = (select crm.current_org()));

-- Per-record visibility, now failing closed: without a user in the context, nothing is visible.
drop policy deals_visible on crm.deals;
drop policy contacts_visible on crm.contacts;
drop policy companies_visible on crm.companies;
drop policy memories_private on crm.memories;
create policy deals_visible on crm.deals as restrictive for all
  using (crm.can_see((select crm.current_app_user()), owner_user_id, 'deal', id));
create policy contacts_visible on crm.contacts as restrictive for all
  using (crm.can_see((select crm.current_app_user()), owner_user_id, 'contact', id));
create policy companies_visible on crm.companies as restrictive for all
  using (crm.can_see((select crm.current_app_user()), owner_user_id, 'company', id));
create policy memories_private on crm.memories as restrictive for all
  using (scope = 'business' or owner_user_id = (select crm.current_app_user()));

-- ---------------------------------------------------------------------------
-- 7. Views run as the caller; functions pin their search_path
-- ---------------------------------------------------------------------------
do $$ declare r record; begin
  for r in select relname from pg_class where relnamespace = 'crm'::regnamespace and relkind = 'v' loop
    execute format('alter view crm.%I set (security_invoker = true)', r.relname);
  end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'crm'::regnamespace and p.prokind = 'f' loop
    execute format('alter function %s set search_path = crm, pg_temp', r.sig);
  end loop;
end $$;

-- Sets the tenant for the current transaction only. The API calls this first in every
-- transaction, with the org it resolved from the signed-in user's membership.
create function crm.set_request_context(p_org uuid, p_user uuid) returns void
language plpgsql volatile set search_path = crm, pg_temp as $$
begin
  if p_org is null then
    raise exception 'set_request_context: org is required' using errcode = '22004';
  end if;
  perform set_config('crm.org_id', p_org::text, true);
  perform set_config('crm.user_id', coalesce(p_user::text, ''), true);
end $$;

-- ---------------------------------------------------------------------------
-- 8. Privileges
-- ---------------------------------------------------------------------------
revoke all on schema crm from public;
revoke all on all tables in schema crm from public;
grant usage on schema crm to crm_app;
grant select, insert, update, delete on all tables in schema crm to crm_app;
revoke insert, update, delete on crm.permissions, crm.notification_types, crm.fx_rates from crm_app;
revoke insert, delete on crm.organizations from crm_app;        -- orgs are provisioned, not created by the app role
revoke update, delete on crm.audit_log from crm_app;            -- append-only
grant usage, select on all sequences in schema crm to crm_app;
revoke execute on all functions in schema crm from public;
grant execute on all functions in schema crm to crm_app;

alter default privileges in schema crm revoke all on tables from public;
alter default privileges in schema crm grant select, insert, update, delete on tables to crm_app;
alter default privileges in schema crm grant usage, select on sequences to crm_app;
alter default privileges in schema crm revoke execute on functions from public;
alter default privileges in schema crm grant execute on functions to crm_app;

-- The migration owner may switch to crm_app (tests, admin tools) without inheriting it.
do $$ begin
  execute format('grant crm_app to %I with inherit false, set true', current_user);
end $$;
