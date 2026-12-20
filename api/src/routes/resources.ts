import { z } from "zod";

/**
 * The CRM records the API serves. Each one is a table in schema crm. The API never names an
 * org in its SQL: row-level security limits every statement to the request's org.
 *
 * Column names in SQL come only from these schemas (never from the request), so building
 * statements from them is safe; every value is a bound parameter.
 */
export interface Resource {
  path: string;
  table: string;
  perms: { view: string; edit: string; remove: string };
  /** Fields accepted on create; update accepts any subset. Unknown fields are refused. */
  fields: z.ZodObject;
  /** Fields that must be present on create. */
  required: string[];
  /** Query-string filters allowed on list (exact match). */
  filters: string[];
  /** Column searched by ?q= (case-insensitive contains). */
  search?: string;
  order: string;
  /** archived_at instead of DELETE. */
  softDelete: boolean;
  /** Filled from the signed-in user when the caller leaves it out. */
  defaultToMe?: string;
  /** Set to the signed-in user whatever the caller sends. */
  alwaysMe?: string;
  /** Tables where a row must be attached to something (lead, deal, company or contact). */
  needsTarget?: boolean;
}

const id = z.uuid();
const text = (max = 500) => z.string().trim().max(max);
const optText = (max = 500) => text(max).nullable();
const date = z.iso.date().nullable();
const datetime = z.iso.datetime({ offset: true }).nullable();
const money = z.union([z.number(), z.string().regex(/^-?\d+(\.\d{1,2})?$/)]).nullable();
const json = z.record(z.string(), z.unknown());
const latLng = z.number().min(-180).max(180).nullable();

export const RESOURCES: Resource[] = [
  {
    path: "companies", table: "companies",
    perms: { view: "companies.view", edit: "companies.edit", remove: "companies.delete" },
    fields: z.strictObject({
      name: text(200).min(1), domain: optText(200), classification: optText(50), sector_id: id.nullable(),
      parent_company_id: id.nullable(), territory_id: id.nullable(), owner_user_id: id.nullable(),
      employee_band: optText(50), annual_revenue: money, phone: optText(50), address: json.nullable(),
      lat: latLng, lng: latLng, linkedin_url: optText(300), custom_fields: json,
    }),
    required: ["name"], filters: ["owner_user_id", "classification", "territory_id", "parent_company_id"],
    search: "name", order: "name", softDelete: true, defaultToMe: "owner_user_id",
  },
  {
    path: "sites", table: "sites",
    perms: { view: "companies.view", edit: "companies.edit", remove: "companies.delete" },
    fields: z.strictObject({
      company_id: id, name: text(200).min(1), site_type: optText(20), address: json.nullable(), lat: latLng, lng: latLng,
      geofence_m: z.number().int().min(10).max(5000).nullable(), visit_tier: optText(1),
      visit_every_days: z.number().int().min(1).max(365).nullable(), territory_id: id.nullable(),
    }),
    required: ["company_id", "name"], filters: ["company_id", "territory_id", "visit_tier"],
    search: "name", order: "name", softDelete: true,
  },
  {
    path: "assets", table: "assets",
    perms: { view: "companies.view", edit: "companies.edit", remove: "companies.delete" },
    fields: z.strictObject({
      company_id: id, site_id: id.nullable(), product_id: id.nullable(), make_model: text(200).min(1),
      is_competitor: z.boolean(), installed_on: date, condition: optText(20), stated_plans: optText(2000),
    }),
    required: ["company_id", "make_model"], filters: ["company_id", "site_id", "is_competitor"],
    search: "make_model", order: "make_model", softDelete: false,
  },
  {
    path: "contacts", table: "contacts",
    perms: { view: "contacts.view", edit: "contacts.edit", remove: "contacts.archive" },
    fields: z.strictObject({
      company_id: id.nullable(), first_name: optText(100), last_name: optText(100),
      title: optText(200), department: optText(100), seniority: optText(20), email: z.email().max(254).nullable(),
      phone: optText(50), mobile: optText(50), whatsapp: optText(50), linkedin_url: optText(300),
      preferred_channel: optText(20), owner_user_id: id.nullable(), do_not_contact: z.boolean(), custom_fields: json,
    }),
    required: [], filters: ["company_id", "owner_user_id"],  // full_name is computed from first + last name
    search: "full_name", order: "full_name", softDelete: true, defaultToMe: "owner_user_id",
  },
  {
    path: "deals", table: "deals",
    perms: { view: "deals.view", edit: "deals.edit", remove: "deals.archive" },
    fields: z.strictObject({
      name: text(200).min(1), company_id: id.nullable(), pipeline_id: id, stage_id: id, owner_user_id: id.nullable(),
      amount: money, currency: z.string().length(3).toUpperCase(), close_date: date,
      probability_override: z.number().min(0).max(100).nullable(), forecast_category: optText(20),
      next_step: optText(500), next_step_due: date, lost_reason: optText(500), competitors: z.array(text(100)).max(20),
      custom_fields: json,
    }),
    required: ["name", "pipeline_id", "stage_id"], filters: ["company_id", "owner_user_id", "pipeline_id", "stage_id"],
    search: "name", order: "created_at desc", softDelete: true, defaultToMe: "owner_user_id",
  },
  {
    path: "visits", table: "visits",
    perms: { view: "visits.plan", edit: "visits.plan", remove: "visits.plan" },
    fields: z.strictObject({
      user_id: id, company_id: id.nullable(), site_id: id.nullable(), deal_id: id.nullable(), site_label: optText(200),
      objective: optText(1000), planned_at: datetime, route_order: z.number().int().nullable(), status: optText(20),
      check_in_at: datetime, check_in_lat: latLng, check_in_lng: latLng, check_in_accuracy_m: z.number().nullable(),
      check_out_at: datetime, outcome: optText(2000), debrief: json.nullable(), custom_fields: json,
    }),
    required: [], filters: ["user_id", "company_id", "site_id", "deal_id", "status"],
    order: "planned_at", softDelete: false, defaultToMe: "user_id",
  },
  {
    path: "tasks", table: "tasks",
    perms: { view: "tasks.view", edit: "tasks.edit", remove: "tasks.delete" },
    fields: z.strictObject({
      task_title: text(300).min(1), due_date: date, status: z.enum(["open", "in_progress", "done", "cancelled"]),
      assigned_to: id.nullable(), reason: optText(1000), lead_id: id.nullable(), deal_id: id.nullable(),
      company_id: id.nullable(), contact_id: id.nullable(), visit_id: id.nullable(),
      priority: z.enum(["low", "medium", "high"]), origin: z.enum(["manual", "ai", "voice", "import", "system"]),
    }),
    required: ["task_title"], filters: ["assigned_to", "status", "deal_id", "company_id", "contact_id", "visit_id"],
    search: "task_title", order: "due_date nulls last", softDelete: false, defaultToMe: "assigned_to", needsTarget: true,
  },
  {
    // Only the quote header for now: the stage gate into Negotiation needs a sent or approved quote.
    path: "quotes", table: "quotes",
    perms: { view: "deals.view", edit: "quotes.edit", remove: "quotes.edit" },
    fields: z.strictObject({
      deal_id: id, version: z.number().int().min(1).max(999),
      status: z.enum(["draft", "pending_approval", "approved", "sent", "accepted", "rejected", "expired"]),
      currency: z.string().length(3).toUpperCase(), valid_until: date, terms: optText(5000),
    }),
    required: ["deal_id", "currency"], filters: ["deal_id", "status"],
    order: "created_at", softDelete: false, alwaysMe: "created_by",
  },
  {
    path: "notes", table: "lead_notes",
    perms: { view: "notes.view", edit: "notes.edit", remove: "notes.delete" },
    fields: z.strictObject({
      note_text: text(10000).min(1), lead_id: id.nullable(), deal_id: id.nullable(),
      company_id: id.nullable(), contact_id: id.nullable(),
    }),
    required: ["note_text"], filters: ["deal_id", "company_id", "contact_id", "lead_id", "created_by"],
    order: "created_at desc", softDelete: false, alwaysMe: "created_by", needsTarget: true,
  },
];
