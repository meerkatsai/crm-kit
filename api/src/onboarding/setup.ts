import { z } from "zod";
import { HttpError } from "../errors.js";
import type { Tx } from "../db.js";

// The setup Tayra fills in during the onboarding call, section by section, and that an admin
// applies after reading it back. Every section is optional: a call that ends early still leaves
// a usable draft, and Apply only touches the sections that are there.

const text = (max: number) => z.string().trim().min(1).max(max);
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "field";

export const FIELD_TYPES = ["text", "long_text", "number", "currency", "date", "boolean", "select", "multi_select", "url", "email", "phone"] as const;

const field = z.object({
  label: text(60),
  type: z.enum(FIELD_TYPES).default("text"),
  options: z.array(text(60)).max(30).default([]),
}).transform((f) => ({ ...f, key: slug(f.label), options: f.type.endsWith("select") ? f.options : [] }));

/** An IANA time zone this runtime knows, canonical or alias (Asia/Kolkata as well as Asia/Calcutta). */
export const isTimeZone = (tz: string) => {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
};
export const timezone = z.string().max(64).refine(isTimeZone, "Not a time zone");
export const DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD.MM.YYYY"] as const;
const weekday = z.number().int().min(1).max(7);

export const locale = z.object({
  country: z.string().regex(/^[A-Z]{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  timezone,
  dateFormat: z.enum(DATE_FORMATS),
  numberFormat: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/),
  workingDays: z.array(weekday).min(1).max(7),
  weekStart: weekday,
}).partial();

export const TEAM_SIZES = ["1", "2-10", "11-50", "51-200", "201+"] as const;

export const APPROVALS = { discounts: "quotes.discount", outbound_email: "email.send", data_export: "contacts.export" } as const;

/** Each section, as the voice service saves it and the review screen edits it. */
export const SECTIONS = {
  /** Who they are, when the call came first and they typed only their number. */
  company: z.object({ name: text(200), industry: text(80), teamSize: z.enum(TEAM_SIZES), role: text(80) }).partial(),
  locale,
  headquarters: z.object({ city: text(80), region: text(80), country: text(80) }).partial(),
  regions: z.array(text(80)).max(30),
  business: z.object({ offering: text(1000), typicalDay: text(1000), visitLabel: text(30) }).partial(),
  accountTypes: z.array(z.object({ label: text(40), fields: z.array(field).max(25).default([]) })).max(12),
  visitFields: z.array(field).max(25),
  pipeline: z.object({
    enabled: z.boolean(),
    stages: z.array(z.object({ name: text(40), probability: z.number().min(0).max(100).optional() })).max(12).default([]),
  }),
  products: z.array(z.object({
    name: text(120), sku: text(40).optional(), price: z.number().min(0).max(1e12).optional(), unit: text(20).optional(),
  })).max(200),
  pricing: z.object({ discountLimitPct: z.number().min(0).max(100), notes: text(500) }).partial(),
  team: z.object({
    structure: text(1000),
    territories: z.array(text(80)).max(50),
    approvals: z.array(z.enum(Object.keys(APPROVALS) as [keyof typeof APPROVALS])),
  }).partial(),
  dataSources: z.object({
    kinds: z.array(z.enum(["spreadsheet", "email", "calendar", "other_crm", "none"])).max(5),
    detail: text(500),
  }).partial(),
  briefing: z.object({ time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour") }),
  /** What the setup can't do; goes to the Meerkats team. */
  requests: z.array(text(500)).max(20),
} as const;

export type SectionName = keyof typeof SECTIONS;
export const SECTION_NAMES = Object.keys(SECTIONS) as SectionName[];
export const setupSchema = z.object(SECTIONS).partial();
export type Setup = z.infer<typeof setupSchema>;

export function parseSection(name: string, value: unknown) {
  if (!(name in SECTIONS)) throw new HttpError(404, `No setup section called ${name}.`);
  const parsed = SECTIONS[name as SectionName].safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, `That ${name} isn't valid: ` + parsed.error.issues.map((i) => `${i.path.join(".") || "value"}: ${i.message}`).join("; "));
  }
  return parsed.data;
}

/**
 * Writes a setup into the org, as the given user, inside the caller's transaction (row-level
 * security scopes every statement to the org). Only the sections present are applied; each is
 * applied as an upsert, so applying twice changes nothing more.
 */
export async function applySetup(tx: Tx, s: Setup, userId: string): Promise<string[]> {
  const done: string[] = [];
  const org: Record<string, unknown> = {};
  if (s.company) Object.assign(org, { name: s.company.name, industry: s.company.industry, team_size: s.company.teamSize });
  if (s.company?.role) await tx.query("update crm.users set title = $2 where id = $1", [userId, s.company.role]);
  if (s.locale) {
    const l = s.locale;
    Object.assign(org, { country: l.country, default_currency: l.currency, timezone: l.timezone, date_format: l.dateFormat,
      number_format: l.numberFormat, working_days: l.workingDays, week_start: l.weekStart });
  }
  if (s.headquarters) org.headquarters = JSON.stringify(s.headquarters);
  if (s.regions) org.sales_regions = s.regions;
  if (s.business?.visitLabel) org.visit_label = s.business.visitLabel;
  if (s.pipeline) org.deals_enabled = s.pipeline.enabled;
  if (s.pricing?.discountLimitPct !== undefined) org.discount_approval_pct = s.pricing.discountLimitPct;
  const cols = Object.keys(org).filter((k) => org[k] !== undefined);
  if (cols.length) {
    await tx.query(`update crm.organizations set ${cols.map((k, i) => `${k} = $${i + 1}`).join(", ")}`, cols.map((k) => org[k]));
    done.push("organization");
  }

  if (s.business?.offering || s.regions) {
    await tx.query(`insert into crm.org_ai_context (org_id, offering, target_geography) values (crm.current_org(), $1::text, coalesce($2::text[], '{}'))
      on conflict (org_id) do update set offering = coalesce($1::text, crm.org_ai_context.offering),
        target_geography = coalesce($2::text[], crm.org_ai_context.target_geography), updated_at = now()`,
    [s.business?.offering ?? null, s.regions ?? null]);
    done.push("business");
  }

  const upsertField = (object: string, f: { key: string; label: string; type: string; options: string[] }, types: string[], order: number) =>
    tx.query(`insert into crm.custom_field_defs (object_type, key, label, field_type, options, account_types, sort_order)
      values ($1, $2, $3, $4, $5, $6, $7)
      on conflict (org_id, object_type, key) do update set label = excluded.label, field_type = excluded.field_type,
        options = excluded.options, account_types = excluded.account_types, sort_order = excluded.sort_order, archived_at = null`,
    [object, f.key, f.label, f.type, JSON.stringify(f.options), types, order]);

  if (s.accountTypes?.length) {
    // An account's type is a select field; each type's own fields show only on accounts of that type.
    const labels = s.accountTypes.map((t) => t.label);
    await upsertField("company", { key: "account_type", label: "Account type", type: "select", options: labels }, [], 0);
    // A field several types share is shown for all of them.
    const byKey = new Map<string, { f: { key: string; label: string; type: string; options: string[] }; types: string[] }>();
    for (const t of s.accountTypes) {
      for (const f of t.fields) {
        if (f.key === "account_type") continue;
        const seen = byKey.get(f.key);
        if (seen) seen.types.push(t.label); else byKey.set(f.key, { f, types: [t.label] });
      }
    }
    let i = 1;
    for (const { f, types } of byKey.values()) await upsertField("company", f, types.length === labels.length ? [] : types, i++);
    done.push("account types");
  }
  if (s.visitFields?.length) {
    let i = 0;
    for (const f of s.visitFields) await upsertField("visit", f, [], i++);
    done.push("visit fields");
  }

  if (s.pipeline?.enabled && s.pipeline.stages.length) {
    const { rows: [pipe] } = await tx.query<{ id: string; deals: number }>(`select p.id,
        (select count(*)::int from crm.deals d where d.pipeline_id = p.id) as deals
      from crm.pipelines p where p.is_default and p.archived_at is null limit 1`);
    if (!pipe) throw new HttpError(409, "There's no default pipeline to set up.");
    if (pipe.deals > 0) throw new HttpError(409, "The pipeline already has deals, so its stages can't be replaced here. Change them in Settings.");
    // Replace the open stages; keep Won and Lost, after them.
    await tx.query("delete from crm.pipeline_stages where pipeline_id = $1 and kind = 'open'", [pipe.id]);
    const n = s.pipeline.stages.length;
    for (const [i, st] of s.pipeline.stages.entries()) {
      await tx.query(`insert into crm.pipeline_stages (pipeline_id, name, sort_order, kind, probability, rotting_days, gate)
        values ($1, $2, $3, 'open', $4, 14, '{}')`, [pipe.id, st.name, i + 1, st.probability ?? Math.round(((i + 1) / (n + 1)) * 100)]);
    }
    await tx.query(`update crm.pipeline_stages set sort_order = $2 + case kind when 'won' then 1 else 2 end
      where pipeline_id = $1 and kind <> 'open'`, [pipe.id, n]);
    done.push("pipeline");
  }

  if (s.products?.length) {
    const { rows: [o] } = await tx.query<{ c: string }>("select default_currency as c from crm.organizations");
    const used = new Set<string>();
    for (const p of s.products) {
      let sku = (p.sku || slug(p.name)).toUpperCase().slice(0, 40);
      for (let n = 2; used.has(sku); n++) sku = `${(p.sku || slug(p.name)).toUpperCase().slice(0, 36)}_${n}`;
      used.add(sku);
      const { rows: [row] } = await tx.query<{ id: string }>(`insert into crm.products (sku, name, unit) values ($1, $2, coalesce($3::text, 'unit'))
        on conflict (org_id, sku) do update set name = excluded.name, unit = case when $3::text is null then crm.products.unit else excluded.unit end, archived_at = null
        returning id`, [sku, p.name, p.unit ?? null]);
      if (p.price !== undefined) {
        await tx.query(`insert into crm.product_prices (product_id, currency, list_price) values ($1, $2, $3)
          on conflict (product_id, currency) do update set list_price = excluded.list_price`, [row!.id, o!.c.trim(), p.price]);
      }
    }
    done.push("products");
  }

  if (s.team?.territories?.length) {
    for (const name of s.team.territories) {
      await tx.query(`insert into crm.territories (name, kind) select $1, 'named'
        where not exists (select 1 from crm.territories where lower(name) = lower($1) and archived_at is null)`, [name]);
    }
    done.push("territories");
  }
  if (s.team?.approvals) {
    // Each of these needs a manager's OK, or not, as they said on the call.
    for (const [k, perm] of Object.entries(APPROVALS)) {
      await tx.query("update crm.org_policies set effect = $2 where perm_key = $1",
        [perm, (s.team.approvals as string[]).includes(k) ? "approve" : "allow"]);
    }
    done.push("approvals");
  }

  if (s.briefing?.time) {
    await tx.query("update crm.users set briefing_time = $2 where id = $1", [userId, s.briefing.time]);
    await tx.query(`insert into crm.notification_prefs (user_id, type_key, channel, enabled, timing)
      values ($1, 'morning_briefing', 'phone_call', true, jsonb_build_object('at', $2::text))
      on conflict (org_id, user_id, type_key, channel) do update set enabled = true, timing = excluded.timing`, [userId, s.briefing.time]);
    done.push("briefing");
  }
  return done;
}
