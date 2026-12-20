-- Test fixture: a small but complete organization. Called by the isolation tests as the
-- migration owner (which bypasses RLS) for two orgs, so every core table has rows in both.
-- Returns the ids the tests need.
create or replace function pg_temp.make_org(p_org uuid, p_tag text) returns jsonb
language plpgsql as $$
declare
  r_mgr uuid; r_rep uuid; mgr uuid; rep1 uuid; rep2 uuid;
  pipe uuid; s1 uuid; s2 uuid; co uuid; site uuid; ct uuid; d1 uuid; d2 uuid;
  prod uuid; q uuid; mtg uuid; terr uuid; ld uuid;
begin
  perform set_config('crm.org_id', p_org::text, true);
  insert into crm.organizations (id, name) values (p_org, 'Org ' || p_tag) on conflict (id) do nothing;

  insert into crm.roles (key, name) values ('t_manager', 'Manager ' || p_tag) returning id into r_mgr;
  insert into crm.roles (key, name) values ('t_rep', 'Rep ' || p_tag) returning id into r_rep;
  insert into crm.role_permissions (role_id, perm_key) select r_mgr, key from crm.permissions;
  insert into crm.role_permissions (role_id, perm_key) select r_rep, key from crm.permissions where not sensitive;

  insert into crm.users (name, email, role, role_id) values ('Manager ' || p_tag, 'mgr@' || p_tag || '.test', 'manager', r_mgr) returning id into mgr;
  insert into crm.users (name, email, role, role_id, manager_id, auth_user_id)
    values ('Rep One ' || p_tag, 'rep1@' || p_tag || '.test', 'rep', r_rep, mgr, 'auth-rep1-' || p_tag) returning id into rep1;
  insert into crm.users (name, email, role, role_id, manager_id) values ('Rep Two ' || p_tag, 'rep2@' || p_tag || '.test', 'rep', r_rep, mgr) returning id into rep2;
  -- The same email in every org: uniqueness is per org.
  insert into crm.users (name, email, role) values ('Shared Person', 'same.person@example.test', 'rep');

  -- Every org needs its own classification catalog: companies default to 'prospect'.
  insert into crm.company_classifications (key, label)
    select k, initcap(k) from unnest(array['prospect', 'customer', 'partner']) k on conflict do nothing;

  insert into crm.pipelines (name, is_default) values ('Pipeline ' || p_tag, true) returning id into pipe;
  insert into crm.pipeline_stages (pipeline_id, name, sort_order, kind, probability) values (pipe, 'Open', 1, 'open', 20) returning id into s1;
  insert into crm.pipeline_stages (pipeline_id, name, sort_order, kind, probability) values (pipe, 'Won', 2, 'won', 100) returning id into s2;

  insert into crm.companies (name, owner_user_id) values ('Company ' || p_tag, rep1) returning id into co;
  insert into crm.sites (company_id, name) values (co, 'Plant ' || p_tag) returning id into site;
  insert into crm.contacts (company_id, first_name, last_name, email, owner_user_id)
    values (co, 'Contact', p_tag, 'contact@' || p_tag || '.test', rep1) returning id into ct;

  insert into crm.deals (name, pipeline_id, stage_id, company_id, owner_user_id, amount, currency)
    values ('Deal one ' || p_tag, pipe, s1, co, rep1, 1000, 'USD') returning id into d1;
  insert into crm.deals (name, pipeline_id, stage_id, company_id, owner_user_id, amount, currency)
    values ('Deal two ' || p_tag, pipe, s1, co, rep2, 2000, 'USD') returning id into d2;
  insert into crm.deal_contacts (deal_id, contact_id) values (d1, ct);
  insert into crm.deal_members (deal_id, user_id) values (d1, rep1);
  insert into crm.deal_plan_steps (deal_id, title) values (d1, 'Pilot') ;
  insert into crm.erp_refs (deal_id, kind, erp_system, erp_id) values (d1, 'sales_order', 'SAP', 'SO-1');

  insert into crm.products (name, sku) values ('Product ' || p_tag, 'SKU-1') returning id into prod;
  insert into crm.product_prices (product_id, currency, list_price) values (prod, 'USD', 500);
  insert into crm.quotes (deal_id, currency) values (d1, 'USD') returning id into q;
  insert into crm.quote_lines (quote_id, product_id, description, list_price, unit_price) values (q, prod, 'Line', 500, 500);

  insert into crm.leads (full_name, owner_user_id) values ('Lead ' || p_tag, rep1) returning id into ld;
  insert into crm.lead_notes (lead_id, deal_id, note_text, created_by) values (ld, d1, 'Note ' || p_tag, rep1);
  insert into crm.tasks (task_title, deal_id, assigned_to) values ('Task ' || p_tag, d1, rep1);
  insert into crm.visits (user_id, company_id, site_id, deal_id) values (rep1, co, site, d1);
  insert into crm.meetings (title, starts_at, deal_id) values ('Meeting ' || p_tag, now(), d1) returning id into mtg;
  insert into crm.meeting_attendees (meeting_id, contact_id) values (mtg, ct);
  insert into crm.messages (channel, direction, contact_id, deal_id, body_text) values ('email', 'outbound', ct, d1, 'Hello ' || p_tag);
  insert into crm.territories (name) values ('Territory ' || p_tag) returning id into terr;
  insert into crm.territory_members (territory_id, user_id) values (terr, rep1);
  insert into crm.memories (scope, content, owner_user_id) values ('private', 'Private to rep2 ' || p_tag, rep2);
  insert into crm.memories (scope, content) values ('business', 'Shared business fact ' || p_tag);
  insert into crm.user_preferences (user_id) values (rep1);

  return jsonb_build_object('org', p_org, 'mgr', mgr, 'rep1', rep1, 'rep2', rep2, 'pipeline', pipe, 'stage', s1,
    'company', co, 'contact', ct, 'deal1', d1, 'deal2', d2, 'product', prod, 'quote', q, 'lead', ld);
end $$;
