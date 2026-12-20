// AI CRM primitives v2: types and contracts for schema_v2.sql
// B2B core (companies, contacts, deals, buying committee, quotes, visits) and settings/admin
// (org, roles, policies, notifications, integrations, tokens, approvals, audit).
import { z } from "zod";
import type { UUID, ISODate, Origin, LeadPriority, LeadSource } from "./primitives";

// ---------------------------------------------------------------- tenancy & access
export type MemberStatus = "invited" | "active" | "suspended" | "removed";
export type PolicyEffect = "allow" | "approve" | "deny";

export interface Organization {
  id: UUID; name: string; industry: string | null; default_currency: string; timezone: string;
  notetaker_bot_name: string | null; price_change_reason_required: boolean; discount_approval_pct: number;
  deal_map_enabled: boolean; created_at: ISODate;
}
export interface Member {
  id: UUID; org_id: UUID; role_id: UUID | null; name: string; first_name: string | null; last_name: string | null;
  email: string; phone: string | null; timezone: string | null; locale: string; call_language: string;
  name_pronunciation: string | null; title: string | null; manager_id: UUID | null; status: MemberStatus;
  email_signature: string | null;
}
export interface Role { id: UUID; org_id: UUID; key: string; name: string; description: string | null; color: string | null; is_system: boolean }
export interface Permission { key: PermissionKey; group_key: PermissionGroup; label: string; description: string | null; sensitive: boolean }

export const PERMISSION_GROUPS = [
  "data_access", "deals", "quotes", "products", "companies", "contacts", "leads", "notes_activities",
  "tasks_reminders", "field", "email", "messaging", "linkedin", "calendar", "knowledge_ai", "organization",
  "territories", "automation", "administration",
] as const;
export type PermissionGroup = (typeof PERMISSION_GROUPS)[number];
// Keep in step with seed_v2.sql (the catalog is data; this union keeps app code honest)
export type PermissionKey =
  | "data.view_all" | "data.team" | "deals.view" | "deals.edit" | "deals.archive" | "pipelines.manage" | "forecast.edit"
  | "quotes.edit" | "quotes.discount" | "products.view" | "products.manage" | "companies.view" | "companies.edit"
  | "companies.delete" | "contacts.view" | "contacts.edit" | "contacts.archive" | "contacts.export" | "leads.view"
  | "leads.edit" | "notes.view" | "notes.edit" | "notes.delete" | "activities.log" | "activities.delete" | "tasks.view"
  | "tasks.edit" | "tasks.delete" | "reminders.manage" | "reminders.assign" | "reminders.team" | "visits.plan"
  | "visits.checkin" | "visits.team" | "email.view" | "email.draft" | "email.send" | "whatsapp.send" | "linkedin.lookup"
  | "linkedin.invite" | "calendar.view" | "calendar.edit" | "memories.recall" | "memories.save" | "memories.view_all"
  | "memories.manage" | "knowledge.search" | "knowledge.manage" | "briefings.manage" | "sources.read" | "research.use"
  | "vocabulary.view" | "vocabulary.teach" | "vocabulary.manage" | "playbooks.view" | "playbooks.personal"
  | "playbooks.team" | "signals.view" | "overview.view" | "teammates.view" | "profile.manage" | "territories.view"
  | "territories.edit_own" | "territories.manage" | "automations.view" | "automations.manage" | "agents.manage"
  | "admin.team" | "admin.roles" | "admin.org" | "admin.billing" | "admin.integrations" | "admin.import"
  | "admin.approve" | "admin.audit";

/** Same rule as permission_effect() in SQL: no role grant = deny; otherwise the org ceiling decides. */
export function effectiveEffect(granted: ReadonlySet<PermissionKey>, ceilings: Partial<Record<PermissionKey, PolicyEffect>>, key: PermissionKey): PolicyEffect {
  if (!granted.has(key)) return "deny";
  return ceilings[key] ?? "allow";
}

/**
 * The one gate every write path (UI, voice, AI agent, automation, API token, MCP) goes through.
 * allow -> execute; approve -> stage in approvals and return its id; deny -> refuse.
 */
export type Actor =
  | { type: "user"; userId: UUID }
  | { type: "agent"; agentKey: AgentKey; onBehalfOf: UUID }
  | { type: "automation"; automationId: UUID; onBehalfOf: UUID }
  | { type: "token"; tokenId: UUID; userId: UUID; canWrite: boolean };
export type GateResult = { outcome: "executed"; result: unknown } | { outcome: "staged"; approvalId: UUID } | { outcome: "denied"; reason: string };

export interface ActionRequest<P = unknown> {
  actionType: string;          // 'deal.set_stage', 'message.send', 'quote.approve_discount'...
  perm: PermissionKey;
  payload: P;
  summary: string;             // one line for Human Command
  rationale?: string;
  evidence?: { kind: string; id: string }[];
  confidence?: number;
  object?: { type: string; id: UUID };
}
export interface ActionGateway {
  run<P>(actor: Actor, req: ActionRequest<P>): Promise<GateResult>;
}
/** Agents in 'propose' mode always stage; 'act' mode still obeys the org ceiling. */
export function gateDecision(effect: PolicyEffect, actor: Actor, agentAutonomy?: AgentAutonomy): "execute" | "stage" | "deny" {
  if (effect === "deny") return "deny";
  if (actor.type === "token" && !actor.canWrite) return "deny";
  if (effect === "approve") return "stage";
  if (actor.type === "agent" && agentAutonomy !== "act") return agentAutonomy === "off" || agentAutonomy === "suggest" ? "deny" : "stage";
  return "execute";
}

// ---------------------------------------------------------------- sales model
export type StageKind = "open" | "won" | "lost";
export interface StageGate { required_fields?: string[]; required_contact_roles?: string[]; require_next_step?: boolean; require_approved_quote?: boolean }
export type GateMiss = { type: "field"; key: string } | { type: "contact_role"; key: string } | { type: "next_step" } | { type: "approved_quote" };
export interface Pipeline { id: UUID; name: string; description: string | null; is_default: boolean }
export interface PipelineStage { id: UUID; pipeline_id: UUID; name: string; sort_order: number; kind: StageKind; probability: number; rotting_days: number | null; gate: StageGate }

export interface Company {
  id: UUID; name: string; domain: string | null; classification: string; sector_id: UUID | null;
  parent_company_id: UUID | null; territory_id: UUID | null; owner_user_id: UUID | null;
  address: { line1?: string; city?: string; region?: string; postcode?: string; country?: string };
  lat: number | null; lng: number | null; custom_fields: Record<string, unknown>; archived_at: ISODate | null;
}
export interface Site { id: UUID; company_id: UUID; name: string; site_type: "hq" | "plant" | "branch" | "store" | "warehouse" | "clinic" | "other"; address: Company["address"]; lat: number | null; lng: number | null; geofence_m: number; visit_tier: "A" | "B" | "C" | null; visit_every_days: number | null; territory_id: UUID | null }
export interface Asset { id: UUID; company_id: UUID; site_id: UUID | null; product_id: UUID | null; make_model: string; is_competitor: boolean; installed_on: string | null; condition: "good" | "fair" | "poor" | "end_of_life" | "unknown"; stated_plans: string | null; last_seen_at: ISODate | null }
export interface DealTrial { id: UUID; deal_id: UUID; kind: "sample" | "trial" | "pilot" | "poc"; items: { product_id?: UUID; description: string; qty: number }[]; shipped_at: ISODate | null; starts_on: string | null; ends_on: string | null; success_criteria: { criterion: string; target: string; result?: string; met?: boolean }[]; result: "pending" | "passed" | "failed" | "extended"; signoffs: { contact_id: UUID; signed_at: ISODate }[] }
export interface ErpRef { id: UUID; deal_id: UUID | null; company_id: UUID | null; kind: "sales_order" | "invoice" | "delivery" | "payment"; erp_system: string; erp_id: string; status: string | null; amount: number | null; currency: string | null; doc_date: string | null; due_date: string | null }
export type Seniority = "c_level" | "vp" | "director" | "manager" | "individual" | "other";
export type Channel = "email" | "phone" | "whatsapp" | "in_person" | "linkedin";
export interface Contact {
  id: UUID; company_id: UUID | null; first_name: string | null; last_name: string | null; full_name: string;
  title: string | null; department: string | null; seniority: Seniority | null; email: string | null; phone: string | null;
  mobile: string | null; whatsapp: string | null; linkedin_url: string | null; preferred_channel: Channel | null;
  owner_user_id: UUID | null; do_not_contact: boolean; consent: Partial<Record<Channel, { status: "granted" | "denied"; at: ISODate; source: string }>>;
  last_contacted_at: ISODate | null; custom_fields: Record<string, unknown>; archived_at: ISODate | null;
}
export type Stance = "supporter" | "neutral" | "skeptic" | "blocker" | "unknown";
export interface DealContact { deal_id: UUID; contact_id: UUID; role_key: string | null; influence: "low" | "medium" | "high" | null; stance: Stance; is_primary: boolean; last_engaged_at: ISODate | null }
export type ForecastCategory = "pipeline" | "best_case" | "commit" | "closed" | "omitted";
export interface Deal {
  id: UUID; name: string; company_id: UUID | null; pipeline_id: UUID; stage_id: UUID; owner_user_id: UUID | null;
  amount: number | null; currency: string; close_date: string | null; probability_override: number | null;
  forecast_category: ForecastCategory | null; next_step: string | null; next_step_due: string | null;
  health_score: number | null; health_reasons: string[]; source: LeadSource | null; source_lead_id: UUID | null;
  lost_reason: string | null; competitors: string[]; stage_changed_at: ISODate; closed_at: ISODate | null;
  custom_fields: Record<string, unknown>; created_via: Origin; archived_at: ISODate | null;
}
export interface DealPlanStep { id: UUID; deal_id: UUID; title: string; owner_side: "us" | "customer" | "joint"; due_date: string | null; done_at: ISODate | null }
export interface Quote { id: UUID; deal_id: UUID; version: number; status: "draft" | "pending_approval" | "approved" | "sent" | "accepted" | "rejected" | "expired"; currency: string; valid_until: string | null }
export interface QuoteLine { id: UUID; quote_id: UUID; product_id: UUID | null; description: string; quantity: number; list_price: number; unit_price: number; price_change_reason: string | null }

export const quoteDiscountPct = (lines: Pick<QuoteLine, "quantity" | "list_price" | "unit_price">[]) => {
  const list = lines.reduce((s, l) => s + l.quantity * l.list_price, 0);
  const sold = lines.reduce((s, l) => s + l.quantity * l.unit_price, 0);
  return list ? Math.round(((list - sold) / list) * 1000) / 10 : 0;
};
/** Above the org threshold a quote can't be sent until Human Command approves it. */
export const quoteNeedsApproval = (lines: QuoteLine[], org: Pick<Organization, "discount_approval_pct">) =>
  quoteDiscountPct(lines) > org.discount_approval_pct;

export type CustomFieldType = "text" | "long_text" | "number" | "currency" | "date" | "boolean" | "select" | "multi_select" | "user" | "url" | "email" | "phone";
export interface CustomFieldDef { id: UUID; object_type: "company" | "contact" | "deal" | "lead" | "visit"; key: string; label: string; field_type: CustomFieldType; options: string[]; required: boolean; show_on: ("create" | "edit" | "detail")[]; sort_order: number }
/** Build a Zod validator for an object's custom_fields from its definitions. */
export function customFieldsSchema(defs: CustomFieldDef[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const d of defs) {
    let t: z.ZodTypeAny =
      d.field_type === "number" || d.field_type === "currency" ? z.number()
      : d.field_type === "boolean" ? z.boolean()
      : d.field_type === "date" ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
      : d.field_type === "select" ? z.enum(d.options as [string, ...string[]])
      : d.field_type === "multi_select" ? z.array(z.enum(d.options as [string, ...string[]]))
      : d.field_type === "email" ? z.string().email()
      : d.field_type === "url" ? z.string().url()
      : z.string();
    shape[d.key] = d.required ? t : t.optional().nullable();
  }
  return z.object(shape).passthrough();
}

export const ContactInput = z.object({
  first_name: z.string().min(1), last_name: z.string().optional(), company_id: z.string().uuid().optional(),
  title: z.string().optional(), email: z.string().email().optional(), phone: z.string().optional(),
  whatsapp: z.string().optional(), linkedin_url: z.string().url().optional(),
  preferred_channel: z.enum(["email", "phone", "whatsapp", "in_person", "linkedin"]).optional(),
}).refine(c => c.email || c.phone || c.whatsapp, { message: "Give at least one way to reach the contact" });
export const CompanyInput = z.object({
  name: z.string().min(1), domain: z.string().optional(), classification: z.string().default("prospect"),
  sector_id: z.string().uuid().optional(), parent_company_id: z.string().uuid().optional(),
  address: z.object({ line1: z.string().optional(), city: z.string().optional(), region: z.string().optional(), postcode: z.string().optional(), country: z.string().optional() }).default({}),
});
export const DealInput = z.object({
  name: z.string().min(1), company_id: z.string().uuid(), pipeline_id: z.string().uuid().optional(),
  amount: z.number().nonnegative().optional(), currency: z.string().length(3).default("USD"),
  close_date: z.string().optional(), next_step: z.string().optional(), primary_contact_id: z.string().uuid().optional(),
});

// ---------------------------------------------------------------- field + comms
export interface Visit {
  id: UUID; user_id: UUID; company_id: UUID | null; deal_id: UUID | null; site_label: string | null; objective: string | null;
  planned_at: ISODate | null; route_order: number | null; status: "planned" | "checked_in" | "completed" | "skipped" | "cancelled";
  check_in_at: ISODate | null; check_in_lat: number | null; check_in_lng: number | null; check_in_accuracy_m: number | null;
  distance_from_site_m: number | null; check_out_at: ISODate | null; outcome: string | null;
  debrief: { met?: UUID[]; learned?: string; next_step?: string; photos?: UUID[] } | null;
}
/** Haversine distance for geofenced check-in (metres). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const CHECKIN_RADIUS_M = 300; // beyond this the check-in is flagged, not blocked
export interface Message { id: UUID; channel: "email" | "whatsapp" | "sms" | "call" | "linkedin" | "chat"; direction: "inbound" | "outbound"; subject: string | null; body_text: string | null; status: string; contact_id: UUID | null; deal_id: UUID | null; is_internal: boolean; occurred_at: ISODate }
export interface Reminder { id: UUID; user_id: UUID; created_by: UUID | null; text: string; remind_at: ISODate; channels: NotificationChannel[]; object_type: string | null; object_id: UUID | null; status: "scheduled" | "sent" | "cancelled" | "snoozed" }

// ---------------------------------------------------------------- intelligence & automation
export const AGENT_KEYS = ["lead_scoring", "pre_meeting_prep", "post_meeting_analysis", "crm_update", "insights", "deep_research", "morning_briefing"] as const;
export type AgentKey = (typeof AGENT_KEYS)[number];
export type AgentAutonomy = "off" | "suggest" | "propose" | "act";
export interface AiAgent { key: AgentKey; enabled: boolean; autonomy: AgentAutonomy; policy: Record<string, unknown> }
export const SIGNAL_TYPES = ["funding", "hiring", "expansion", "product_launch", "partnership", "leadership_change", "regulatory", "tech_migration", "m_and_a", "customer_growth", "champion_left", "competitor_mentioned", "went_quiet", "health_drop"] as const;
export interface Approval {
  id: UUID; action_type: string; perm_key: PermissionKey | null; payload: unknown; edited_payload: unknown | null;
  summary: string; rationale: string | null; evidence: { kind: string; id: string }[]; confidence: number | null;
  proposed_by_type: "user" | "agent" | "automation" | "token"; proposed_by_id: string | null; assignee_id: UUID | null;
  status: "pending" | "approved" | "rejected" | "expired" | "executed" | "failed"; decided_by: UUID | null; decision_note: string | null; created_at: ISODate;
}
export const AutomationSpec = z.object({
  name: z.string().min(1),
  trigger: z.discriminatedUnion("type", [
    z.object({ type: z.literal("event"), event: z.enum(["lead.created", "deal.created", "deal.stage_changed", "deal.went_quiet", "visit.completed", "meeting.held", "message.inbound", "signal.detected", "quote.submitted"]), filter: z.record(z.unknown()).default({}) }),
    z.object({ type: z.literal("schedule"), cron: z.string(), timezone: z.string().default("UTC") }),
  ]),
  conditions: z.array(z.object({ field: z.string(), op: z.enum(["eq", "neq", "gt", "lt", "in", "contains", "empty", "not_empty"]), value: z.unknown().optional() })).default([]),
  actions: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("create_task"), title: z.string(), due_in_days: z.number().int().default(1), assign_to: z.enum(["owner", "manager"]).default("owner") }),
    z.object({ type: z.literal("notify"), notification: z.string(), to: z.enum(["owner", "manager", "deal_team"]) }),
    z.object({ type: z.literal("set_field"), field: z.string(), value: z.unknown() }),
    z.object({ type: z.literal("draft_message"), channel: z.enum(["email", "whatsapp"]), template: z.string() }),
    z.object({ type: z.literal("run_agent"), agent: z.enum(AGENT_KEYS) }),
    z.object({ type: z.literal("request_approval"), summary: z.string() }),
  ])).min(1),
  requires_approval: z.boolean().default(false),
});
export type AutomationSpec = z.infer<typeof AutomationSpec>;

// ---------------------------------------------------------------- settings: notifications
export const NOTIFICATION_CHANNELS = ["in_app", "email", "phone_call", "sms", "slack_dm", "teams_dm"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export const NOTIFICATION_TYPES = ["morning_espresso", "morning_briefing", "pre_meeting_brief", "post_call_coach", "post_meeting_debrief", "visit_debrief", "deal_health_alert", "critical_signal", "approval_request", "reminder", "meeting_change", "customer_reply", "territory_news"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export interface NotificationPref { user_id: UUID | null; type_key: NotificationType; channel: NotificationChannel; enabled: boolean; timing: { at?: string; minutes_before?: number; days?: number[]; when?: string } }
/** User override > org default > off. SMS also needs the user's own opt-in. */
export function resolvePref(orgDefault: NotificationPref | undefined, userPref: NotificationPref | undefined, smsOptIn: boolean) {
  const p = userPref ?? orgDefault;
  const enabled = !!p?.enabled && (p.channel !== "sms" || smsOptIn);
  return { enabled, timing: p?.timing ?? {} };
}

// ---------------------------------------------------------------- settings: integrations & platform
export type PersonalProvider = "gmail" | "outlook" | "zoho_mail" | "google_drive" | "dropbox" | "linkedin" | "granola" | "fireflies" | "otter" | "hubspot" | "zoho_crm";
export type OrgProvider = "slack" | "teams" | "hubspot" | "zoho_crm" | "salesforce" | "trade_show_scanner" | "meerkats";
export interface ConnectedAccount { id: UUID; user_id: UUID; provider: PersonalProvider; account_label: string | null; scopes: string[]; status: "connected" | "expired" | "revoked" | "error"; last_synced_at: ISODate | null; last_error: string | null }
export interface OrgIntegration { provider: OrgProvider; mode: "sync" | "live_read" | "notify"; sync_direction: "inbound" | "outbound" | "both" | null; config: Record<string, unknown>; status: string; last_synced_at: ISODate | null }
export interface ApiToken { id: UUID; name: string; prefix: string; can_write: boolean; scopes: string[]; client_kind: "token" | "mcp_oauth"; client_name: string | null; last_used_at: ISODate | null; expires_at: ISODate | null; revoked_at: ISODate | null }
export interface ImportJob { id: UUID; source: "file" | "hubspot" | "zoho_crm" | "salesforce" | "trade_show_scanner"; files: { name: string; sheet?: string; object_type: "company" | "contact" | "deal"; rows: number }[]; mapping: Record<string, Record<string, string>>; status: "uploaded" | "mapped" | "validating" | "ready" | "running" | "done" | "failed" | "rolled_back"; counts: Record<string, { created: number; updated: number; skipped: number; errors: number }> }
export interface Subscription { plan: "trial" | "pro" | "enterprise"; interval: "month" | "year" | "org_days" | null; seats: number; status: "trialing" | "active" | "past_due" | "cancelled"; trial_ends_at: ISODate | null }

// ---------------------------------------------------------------- settings information architecture
/** Settings screens, the tables behind them, and the permission that unlocks editing. */
export const SETTINGS_MAP = {
  personal: [
    { key: "profile", label: "Profile", tables: ["users"], fields: ["first_name", "last_name", "name_pronunciation", "call_language", "email", "phone", "timezone", "email_signature"], perm: "profile.manage" },
    { key: "preferences", label: "Preferences", tables: ["user_preferences"], fields: ["nav_items", "follow_voice_navigation", "default_pipeline_id", "sidebar_collapsed", "theme"], perm: "profile.manage" },
    { key: "notifications", label: "Notifications & briefing", tables: ["notification_prefs", "sms_consent"], perm: "profile.manage" },
    { key: "ai_personalization", label: "AI personalization", tables: ["user_ai_context", "memories", "playbooks"], perm: "profile.manage" },
    { key: "connected_accounts", label: "Connected accounts", tables: ["connected_accounts"], perm: "profile.manage" },
    { key: "apps", label: "Get the apps", tables: [], perm: null },
  ],
  organization: [
    { key: "general", label: "General", tables: ["organizations", "org_domains", "shared_inboxes"], perm: "admin.org" },
    { key: "org_notifications", label: "Notifications", tables: ["notification_prefs", "notification_channel_routes"], perm: "admin.org" },
    { key: "people", label: "People & access", tables: ["users", "invitations", "roles", "role_permissions", "org_policies"], perm: "admin.team" },
    { key: "sales_setup", label: "Sales setup", tables: ["pipelines", "pipeline_stages", "custom_field_defs", "sectors", "contact_roles", "company_classifications", "products", "product_prices", "territories", "meeting_brief_rules"], perm: "admin.org" },
    { key: "ai_automation", label: "AI & automation", tables: ["org_ai_context", "meeting_brief_rules", "ai_agents", "automations", "hearing_vocabulary", "knowledge_sources"], perm: "agents.manage" },
    { key: "integrations", label: "Integrations", tables: ["org_integrations", "external_ids"], perm: "admin.integrations" },
  ],
  administration: [
    { key: "import", label: "CRM import", tables: ["import_jobs"], perm: "admin.import" },
    { key: "api", label: "API & MCP", tables: ["api_tokens"], perm: "admin.integrations" },
    { key: "approvals", label: "Human Command", tables: ["approvals"], perm: "admin.approve" },
    { key: "audit", label: "Audit log", tables: ["audit_log"], perm: "admin.audit" },
    { key: "billing", label: "Billing", tables: ["subscriptions"], perm: "admin.billing" },
  ],
} as const satisfies Record<string, readonly { key: string; label: string; tables: readonly string[]; perm: PermissionKey | null; fields?: readonly string[] }[]>;

// ---------------------------------------------------------------- deal-level AI grounding
export interface DealContext {
  deal: Deal & { stage: string; stage_kind: StageKind; pipeline: string };
  company: Company | null;
  buying_committee: { contact_id: UUID; name: string; title: string | null; role: string | null; stance: Stance; influence: string | null; last_engaged_at: ISODate | null }[];
  signals: { days_since_last_activity: number; days_in_stage: number; rotting_days: number | null; close_date_passed: boolean; no_next_step: boolean; overdue_tasks: number; critical_signals: number; roles_missing: string[]; has_blocker: boolean; engaged_30d: number; weighted_amount: number } | null;
  plan: DealPlanStep[]; quotes: { version: number; status: Quote["status"]; currency: string; total: number }[];
  notes: { id: UUID; note_text: string; created_at: ISODate }[]; tasks: { id: UUID; task_title: string; due_date: string | null; status: string; origin: Origin }[];
  activities: { activity_type: string; description: string; created_at: ISODate }[];
  visits: Pick<Visit, "planned_at" | "status" | "outcome" | "debrief">[];
  open_signals: { signal_type: string; severity: string; title: string; detected_at: ISODate }[];
  generated_at: ISODate;
}
/** Deterministic 0-100 health score from v_deal_signals; the AI explains it, it doesn't invent it. */
export function healthScore(s: NonNullable<DealContext["signals"]>): { score: number; reasons: string[] } {
  let score = 100; const reasons: string[] = [];
  const hit = (cond: boolean, pts: number, why: string) => { if (cond) { score -= pts; reasons.push(why); } };
  hit(s.days_since_last_activity >= 21, 25, `No activity for ${s.days_since_last_activity} days`);
  hit(s.days_since_last_activity >= 10 && s.days_since_last_activity < 21, 10, `Quiet for ${s.days_since_last_activity} days`);
  hit(!!s.rotting_days && s.days_in_stage > s.rotting_days, 15, `${s.days_in_stage} days in stage`);
  hit(s.no_next_step, 15, "No next step");
  hit(s.close_date_passed, 15, "Close date has passed");
  hit(s.roles_missing.length > 0, 10 * s.roles_missing.length, `Missing ${s.roles_missing.join(", ")}`);
  hit(s.has_blocker, 10, "A blocker is on the buying committee");
  hit(s.overdue_tasks > 0, 5, `${s.overdue_tasks} overdue task(s)`);
  hit(s.critical_signals > 0, 10, `${s.critical_signals} critical signal(s)`);
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

export type { LeadPriority };
