// Static catalogs for settings and access control. Mirrors crm-primitives v2 (permissions, notification
// types, providers) and Otto's settings screens. Data the org edits lives in state; these are the menus.

// ---------- permissions (grouped like the Roles & permissions screen) ----------
export const PERM_GROUPS = [
  ["data_access", "Data access", [
    ["data.view_all", "View all organization data", "Every record, not just your own, shared and team rows"],
    ["data.team", "Your team's records", "Deals, accounts and visits of the people who report to you"]]],
  ["deals", "Deals", [
    ["deals.view", "View deals", "Deals and pipeline summaries"],
    ["deals.edit", "Edit deals", "Create and update deals, stages and members"],
    ["deals.archive", "Archive and merge deals", "Archive deals and merge duplicates"],
    ["pipelines.manage", "Manage pipelines", "Stages, probabilities and stage gates"]]],
  ["quotes", "Quotes and products", [
    ["quotes.edit", "Build quotes", "Create quotes and line items"],
    ["quotes.discount", "Discount above the limit", "Send a quote above the rep discount limit"],
    ["products.manage", "Manage products", "Catalog, prices and categories"]]],
  ["contacts", "Contacts and accounts", [
    ["contacts.view", "View contacts", ""],
    ["contacts.edit", "Edit contacts", "Create and update contacts"],
    ["contacts.archive", "Archive contacts", ""],
    ["contacts.export", "Export contacts", "Download contact lists as CSV"],
    ["accounts.edit", "Edit accounts", "Create accounts, sites and installed base"]]],
  ["field", "Field work", [
    ["visits.plan", "Plan visits", "Plan routes and visits"],
    ["visits.checkin", "Check in", "Check in and debrief with location"],
    ["visits.team", "See team visits", "Managers see reports' check-ins"]]],
  ["messaging", "Email and messaging", [
    ["email.draft", "Draft emails", "Create drafts for review"],
    ["email.send", "Send emails", "Send on the user's behalf"],
    ["whatsapp.send", "Send WhatsApp", ""],
    ["calendar.edit", "Edit calendar", "Schedule and cancel meetings"]]],
  ["knowledge_ai", "Knowledge and AI", [
    ["memories.save", "Save memories", "Teach Tayra new facts"],
    ["memories.manage", "Manage business memories", "Edit or remove what Tayra learned"],
    ["briefings.manage", "Manage briefings", "Morning and pre-meeting brief rules"],
    ["playbooks.team", "Manage team playbooks", ""],
    ["research.use", "Use research", "Web and company lookups"]]],
  ["territories", "Territories", [
    ["territories.edit_own", "Edit your territories", ""],
    ["territories.manage", "Manage every territory", "Assign, archive and refresh"]]],
  ["automation", "Automation", [
    ["automations.manage", "Manage automations", "Turn rules on and change thresholds"],
    ["agents.manage", "Configure AI agents", "Autonomy for each agent"]]],
  ["administration", "Administration", [
    ["admin.team", "Manage the team", "Invite, remove, change roles, suspend"],
    ["admin.roles", "Manage roles and policies", ""],
    ["admin.org", "Manage organization", "Settings, taxonomies and custom fields"],
    ["admin.billing", "Manage billing", ""],
    ["admin.integrations", "Manage integrations", "Integrations, tokens and MCP"],
    ["admin.import", "Import CRM data", ""],
    ["admin.approve", "Approve staged actions", "Decide manager approvals in Human Command"],
    ["admin.audit", "View audit log", ""]]],
];
export const PERMS = PERM_GROUPS.flatMap(([, , ps]) => ps.map(([k]) => k));
export const PERM_LABEL = Object.fromEntries(PERM_GROUPS.flatMap(([, , ps]) => ps.map(([k, l]) => [k, l])));
const ALL = PERMS;
const NOT = (...ks) => ALL.filter((k) => !ks.includes(k) && !ks.some((x) => x.endsWith("*") && k.startsWith(x.slice(0, -1))));

export const DEFAULT_ROLES = [
  { key: "owner", name: "Owner", color: "pending", system: true, desc: "Full control, including billing and roles", perms: ALL },
  { key: "admin", name: "Admin", color: "success", system: true, desc: "Runs the workspace and sees all data", perms: NOT("admin.billing") },
  { key: "manager", name: "Manager", color: "info", system: true, desc: "Leads a team and approves their actions", perms: NOT("data.view_all", "admin.team", "admin.roles", "admin.org", "admin.billing", "admin.integrations", "admin.import", "pipelines.manage", "products.manage", "territories.manage", "automations.manage", "agents.manage") },
  { key: "rep", name: "Rep", color: "violet", system: true, desc: "Works own accounts and deals", perms: NOT("data.*", "deals.archive", "pipelines.manage", "quotes.discount", "products.manage", "contacts.archive", "visits.team", "memories.manage", "briefings.manage", "playbooks.team", "territories.manage", "automations.manage", "agents.manage", "admin.*") },
];
// Org ceilings over every role: allow leaves the role in control, approve routes to Human Command, deny blocks
export const DEFAULT_POLICIES = { "email.send": "approve", "contacts.export": "approve", "quotes.discount": "approve" };

// ---------- notifications ----------
export const CHANNELS = [["in_app", "In app"], ["email", "Email"], ["phone_call", "Phone call"], ["sms", "Text"], ["slack_dm", "Slack DM"], ["teams_dm", "Teams DM"]];
export const NOTIF_TYPES = [
  ["morning_briefing", "Morning briefing", "Today's visits, deals and task focus", ["in_app", "email", "phone_call", "sms", "slack_dm", "teams_dm"], "time"],
  ["morning_espresso", "Morning Espresso", "Account, competitor and market signals", ["email", "phone_call", "slack_dm", "teams_dm"], "time"],
  ["pre_meeting_brief", "Pre-meeting brief", "Context before external meetings and visits", ["in_app", "email", "phone_call", "sms", "slack_dm", "teams_dm"], "60 min before (call 15, text 30)"],
  ["visit_debrief", "Visit debrief", "A prompt or call right after you check out", ["in_app", "phone_call"], "At check-out"],
  ["post_call_coach", "Post-call coach", "Coaching once a transcript is processed", ["email", "slack_dm", "teams_dm"], "When generated"],
  ["deal_health_alert", "Deal health alerts", "Large health score drops", ["in_app", "email", "slack_dm", "teams_dm"], "When generated"],
  ["critical_signal", "Critical signal alerts", "Champion risk, competitors, deals going quiet", ["in_app", "email", "slack_dm", "teams_dm"], "When generated"],
  ["approval_request", "Approval requests", "Actions waiting for you in Human Command", ["in_app", "email", "slack_dm", "teams_dm"], "When it happens"],
  ["reminder", "Scheduled reminders", "Reminders you or your manager set", ["in_app", "email", "phone_call", "sms", "slack_dm", "teams_dm"], "When due"],
  ["meeting_change", "Meeting changes", "A customer meeting today or tomorrow moved or was cancelled", ["in_app", "email", "sms", "slack_dm"], "When it happens"],
  ["customer_reply", "Customer replies", "A customer replied to your email", ["in_app", "email", "slack_dm", "teams_dm"], "When it happens"],
  ["territory_news", "Territory news", "The best new company news in your territory, once a day", ["in_app", "email", "slack_dm"], "Weekdays 11:00"],
];
export const DEFAULT_ORG_NOTIF = Object.fromEntries(NOTIF_TYPES.map(([k, , , chans]) => [k, Object.fromEntries(chans.map((c) => [c, c === "in_app" || (c === "email" && !["territory_news", "post_call_coach"].includes(k)) || (c === "phone_call" && k === "visit_debrief")]))]));

// ---------- AI personalization ----------
export const SIGNAL_TYPES = [["funding", "Funding"], ["hiring", "Hiring"], ["expansion", "Expansion"], ["product_launch", "Product launch"], ["partnership", "Partnership"], ["leadership_change", "Leadership change"], ["regulatory", "Regulatory or compliance change"], ["tech_migration", "Tech migration"], ["m_and_a", "M&A"], ["customer_growth", "Customer growth"], ["capex", "Capex or new plant"], ["tender", "Tender published"]];

// ---------- connections ----------
export const PERSONAL_PROVIDERS = [
  ["gmail", "Gmail", "Sync email, spot signals and draft replies", "mail"], ["outlook", "Outlook", "Sync email and calendar from Microsoft 365", "mail"],
  ["google_calendar", "Google Calendar", "Meetings and visits on your calendar", "activity"], ["google_drive", "Google Drive", "Search and attach files", "file"],
  ["whatsapp", "WhatsApp Business", "Log and send customer WhatsApp messages", "send"], ["linkedin", "LinkedIn", "Look up people and send invitations", "users"],
  ["fireflies", "Fireflies.ai", "Import meeting transcripts", "mic"],
];
export const ORG_PROVIDERS = [
  ["meerkats", "Meerkats", "Context and event layer: contacts, stages, timeline and Human Command", "db", "live"],
  ["slack", "Slack", "Briefings, deal alerts and approvals in Slack", "send", "notify"],
  ["teams", "Microsoft Teams", "Briefings and alerts in Teams", "send", "notify"],
  ["hubspot", "HubSpot", "Keep deals, companies and contacts in step, both ways", "refresh", "sync"],
  ["zoho_crm", "Zoho CRM", "Keep deals, companies and contacts in step", "refresh", "sync"],
  ["tally", "Tally / ERP", "Read orders, invoices and payment status", "file", "live"],
];

export const CLASSIFICATIONS = ["prospect", "customer", "partner", "distributor", "competitor", "vendor", "internal", "unknown"];
export const BRIEF_SECTIONS = [["attendees", "Who's in the room"], ["deal_status", "Deal status and stage"], ["open_risks", "Open risks"], ["last_touch", "Last conversation"], ["promises", "Promises we owe"], ["agenda", "Suggested agenda"], ["ask", "The one ask"], ["competitor", "Competitor notes"]];
export const NAV_LOCKED = ["today", "settings"];
