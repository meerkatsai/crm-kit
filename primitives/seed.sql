-- Seed data: international SaaS/services examples, USD values (guide, prompt 2).
insert into users (id, name, email, role) values
  ('00000000-0000-0000-0000-000000000001', 'Maya Collins', 'maya@acme-crm.io',   'manager'),
  ('00000000-0000-0000-0000-000000000002', 'Leo Fernandes', 'leo@acme-crm.io',  'rep'),
  ('00000000-0000-0000-0000-000000000003', 'Aiko Tanaka',  'aiko@acme-crm.io',  'rep');

insert into leads (id, full_name, company_name, email, phone, source, status, priority, owner_user_id, deal_value_usd, created_at, status_changed_at) values
  ('10000000-0000-0000-0000-000000000001', 'Priya Raman',  'Northwind Logistics', 'priya@northwind.co',  '+44 20 7946 0101', 'outbound', 'proposal',    'high',   '00000000-0000-0000-0000-000000000002', 48000,  now() - interval '40 days', now() - interval '12 days'),
  ('10000000-0000-0000-0000-000000000002', 'Daniel Ortiz', 'Acme Health',         'daniel@acmehealth.com','+1 415 555 0142',  'referral', 'negotiation', 'high',   '00000000-0000-0000-0000-000000000003', 126000, now() - interval '75 days', now() - interval '35 days'),
  ('10000000-0000-0000-0000-000000000003', 'Mei Chen',     'Brightline Retail',   'mei@brightline.sg',   '+65 6123 4567',    'website',  'qualified',   'medium', '00000000-0000-0000-0000-000000000002', 18000,  now() - interval '9 days',  now() - interval '4 days'),
  ('10000000-0000-0000-0000-000000000004', 'Lena Fischer', 'Orbit Freight GmbH',  'lena@orbitfreight.de','+49 30 901820',     'event',    'won',         'medium', '00000000-0000-0000-0000-000000000003', 64000,  now() - interval '60 days', now() - interval '6 days'),
  ('10000000-0000-0000-0000-000000000005', 'Tom Becker',   'Halcyon Bank',        'tom@halcyon.bank',    '+1 212 555 0199',  'partner',  'contacted',   'low',    '00000000-0000-0000-0000-000000000001', 240000, now() - interval '30 days', now() - interval '30 days');

insert into lead_notes (lead_id, note_text, created_by, created_at) values
  ('10000000-0000-0000-0000-000000000001', 'Security questionnaire sent; Priya wants SSO before signing.', '00000000-0000-0000-0000-000000000002', now() - interval '3 days'),
  ('10000000-0000-0000-0000-000000000002', 'Legal reviewing DPA. Daniel went quiet after pricing call.', '00000000-0000-0000-0000-000000000003', now() - interval '22 days'),
  ('10000000-0000-0000-0000-000000000004', 'Contract signed. Kickoff not yet scheduled.', '00000000-0000-0000-0000-000000000003', now() - interval '6 days');

insert into tasks (lead_id, task_title, due_date, status, assigned_to, created_at) values
  ('10000000-0000-0000-0000-000000000001', 'Share SSO setup doc', current_date + 2, 'open', '00000000-0000-0000-0000-000000000002', now() - interval '3 days'),
  ('10000000-0000-0000-0000-000000000003', 'Book product demo', current_date - 1, 'open', '00000000-0000-0000-0000-000000000002', now() - interval '5 days');

insert into activities (lead_id, activity_type, description, created_at) values
  ('10000000-0000-0000-0000-000000000002', 'email_sent', 'Follow-up on DPA', now() - interval '18 days'),
  ('10000000-0000-0000-0000-000000000002', 'email_sent', 'Checking in on legal review', now() - interval '12 days'),
  ('10000000-0000-0000-0000-000000000002', 'call_logged', 'No answer, voicemail left', now() - interval '8 days');
