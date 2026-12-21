import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Identity } from "../auth/identity.js";
import type { Db, OrgContext, Tx } from "../db.js";
import { HttpError, notFound } from "../errors.js";
import { hashToken, parse, parseId, requirePermission } from "../http.js";
import { applySetup, locale, parseSection, SECTION_NAMES, setupSchema, TEAM_SIZES } from "./setup.js";
import { isStaff } from "../staff.js";
import { ENGINES, type Engine, VoiceError, type VoiceService } from "./voice.js";
import { companyDomain, lookUpWebsite, type Website } from "./website.js";

// Voice onboarding: the About-you page, Tayra's call, and the setup an admin reviews and applies.
//
//   POST /onboarding                     About you: creates the org and places the call
//   GET  /orgs/:org/onboarding           the latest session, polled by the call screen
//   POST /orgs/:org/onboarding/call      call again
//   PUT  /orgs/:org/onboarding/draft     "Change something" on the review screen
//   POST /orgs/:org/onboarding/apply     applies the draft to the CRM
//   POST /orgs/:org/onboarding/skip      finish later
//   GET  /orgs/:org/setup                what the setup put in the CRM, for the app to load
//   /voice/onboarding/:id/...            the voice service, with the call's own token

type Vars = { identity: Identity; ctx: OrgContext & { role: string | null } };
type C = Context<{ Variables: Vars }>;

export interface OnboardingDeps {
  db: Db;
  voice?: VoiceService;
  voiceSecret?: string;
  maxOwnedOrgs: number;
  lookUpWebsite?: (domain: string) => Promise<Website | null>;
  /** Meerkats staff may pick the voice agent for a call, to compare them. */
  staffEmails: ReadonlySet<string>;
  log: (message: string, fields?: Record<string, unknown>) => void;
}

const MAX_CALLS = 5;
const text = (max: number) => z.string().trim().min(1).max(max);
// With a call, the number is all they type: Tayra asks the rest. Without one, they fill in the form.
const aboutYou = z.object({
  company: text(200).optional(),
  industry: text(80).optional(),
  role: text(80).optional(),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "Enter the mobile number with its country code."),
  city: text(80).optional(),
  teamSize: z.enum(TEAM_SIZES).optional(),
  locale: locale.required(),
  call: z.boolean().default(true),
  consent: z.boolean().default(false),
  /** Meerkats staff only: which voice agent calls. */
  engine: z.enum(ENGINES).optional(),
}).refine((v) => !v.call || v.consent, { path: ["consent"], message: "Agree to the recorded call, or set up without one." })
  .refine((v) => v.call || (v.company && v.industry && v.role && v.teamSize), { path: ["company"],
    message: "Fill in your company, industry, role and team size, or let Tayra call you." });

/** A name to hold the org until Tayra hears the real one: the website's title, else the email domain. */
function interimName(website: Website | null, domain: string | null): string {
  const title = website?.title?.split(/\s+[|–—-]\s+/)[0]?.trim();
  if (title && title.length <= 80) return title;
  const label = domain?.split(".")[0]?.replace(/[-_]+/g, " ").trim();
  return label ? label.replace(/\b\w/g, (c) => c.toUpperCase()) : "My company";
}

const SESSION_COLS = `id, status, profile, draft, transcript, phone, call_attempts, call_error, call_started_at, call_ended_at,
  applied_at, created_at, updated_at`;

export function mountOnboarding(
  app: Hono<{ Variables: Vars }>, authed: Hono<{ Variables: Vars }>, org: Hono<{ Variables: Vars }>,
  inOrg: <T>(c: C, fn: (tx: Tx) => Promise<T>) => Promise<T>, deps: OnboardingDeps,
) {
  const lookUp = deps.lookUpWebsite ?? lookUpWebsite;

  // ---------- About you: create the org, fill in what we know, place the call ----------
  authed.post("/onboarding", async (c) => {
    const body = parse(aboutYou, await c.req.json().catch(() => null));
    const identity = c.get("identity");
    const engine = engineFor(identity, body.engine);
    const domain = companyDomain(identity.email);
    const website = domain ? await lookUp(domain) : null;
    const name = body.company ?? interimName(website, domain);

    const orgId = await deps.db.beforeOrg(async (tx) => (await tx.query<{ id: string }>(
      "select crm.provision_org($1, $2, $3, $4, $5) as id",
      [identity.authId, identity.email, identity.name ?? "", name, deps.maxOwnedOrgs])).rows[0]!.id);

    const created = await deps.db.asMember(identity.authId, orgId, async (tx, member) => {
      const l = body.locale;
      await tx.query(`update crm.organizations set industry = $1, country = $2, default_currency = $3, timezone = $4, date_format = $5,
          number_format = $6, working_days = $7, week_start = $8, domain = $9, website = $10, team_size = $11`,
      [body.industry ?? null, l.country, l.currency, l.timezone, l.dateFormat, l.numberFormat, l.workingDays, l.weekStart, domain,
        website?.url ?? null, body.teamSize ?? null]);
      await tx.query("update crm.users set title = $2, phone = $3, timezone = $4, city = $5 where id = $1",
        [member.userId, body.role ?? null, body.phone, l.timezone, body.city ?? null]);
      // company is null when they only gave their number: Tayra asks for it.
      const profile = { company: body.company ?? null, industry: body.industry ?? null, role: body.role ?? null, city: body.city ?? null,
        teamSize: body.teamSize ?? null,
        domain, website, locale: l };
      // Without a call they set it up themselves on the review screen.
      const { rows } = await tx.query<{ id: string }>(`insert into crm.onboarding_sessions (user_id, status, profile, phone, consent_at, draft)
        values ($1, $2, $3, $4, $5, $6) returning id`,
      [member.userId, body.call ? "ready" : "review", profile, body.phone, body.consent ? new Date() : null,
        { locale: l, ...(body.city ? { headquarters: { city: body.city } } : {}) }]);
      return { userId: member.userId, sessionId: rows[0]!.id };
    });
    if (!created) throw new HttpError(500, "The organization was created but couldn't be opened. Reload to continue.");
    deps.log("onboarding started", { orgId, call: body.call });

    const ctx = { orgId, userId: created.userId };
    if (body.call) await callNow(ctx, created.sessionId, engine);
    const session = await deps.db.inOrg(ctx, (tx) => latest(tx));
    return c.json({ organization: { id: orgId, name }, onboarding: session }, 201);
  });

  // ---------- inside the org ----------
  org.get("/onboarding", (c) => inOrg(c, async (tx) => c.json({ onboarding: await latest(tx), calls: !!deps.voice })));

  org.post("/onboarding/call", async (c) => {
    const body = parse(z.object({ engine: z.enum(ENGINES).optional() }), await c.req.json().catch(() => ({})));
    const engine = engineFor(c.get("identity"), body.engine);
    const id = await inOrg(c, async (tx) => {
      await requirePermission(tx, "admin.org");
      const s = await latest(tx);
      if (!s) throw notFound();
      return s.id as string;
    });
    await callNow(c.get("ctx"), id, engine);
    return inOrg(c, async (tx) => c.json({ onboarding: await latest(tx) }));
  });

  org.put("/onboarding/draft", async (c) => {
    const draft = parse(setupSchema, await c.req.json().catch(() => null));
    return inOrg(c, async (tx) => {
      await requirePermission(tx, "admin.org");
      const { rows } = await tx.query(`update crm.onboarding_sessions set draft = $1, updated_at = now(),
          status = case when status in ('in_call', 'calling') then status else 'review' end
        where id = (select id from crm.onboarding_sessions order by created_at desc limit 1) and status <> 'applied'
        returning ${SESSION_COLS}`, [draft]);
      if (!rows[0]) throw new HttpError(409, "This setup has already been applied. Change it in Settings.");
      return c.json({ onboarding: rows[0] });
    });
  });

  org.post("/onboarding/apply", (c) => inOrg(c, async (tx) => {
    await requirePermission(tx, "admin.org");
    const { rows: [s] } = await tx.query<{ id: string; status: string; draft: unknown }>(
      "select id, status, draft from crm.onboarding_sessions order by created_at desc limit 1 for update");
    if (!s) throw notFound();
    if (s.status === "applied") throw new HttpError(409, "This setup has already been applied.");
    if (s.status === "calling" || s.status === "in_call") throw new HttpError(409, "Wait for the call to finish before applying the setup.");
    const setup = parse(setupSchema, s.draft);
    const applied = await applySetup(tx, setup, c.get("ctx").userId);
    await tx.query(`update crm.onboarding_sessions set status = 'applied', applied_at = now(), applied_by = crm.current_app_user(),
      updated_at = now(), call_token_hash = null where id = $1`, [s.id]);
    await tx.query("update crm.organizations set onboarded_at = coalesce(onboarded_at, now())");
    deps.log("onboarding applied", { orgId: c.get("ctx").orgId, sections: applied });
    return c.json({ applied, onboarding: await latest(tx) });
  }));

  org.post("/onboarding/skip", (c) => inOrg(c, async (tx) => {
    await requirePermission(tx, "admin.org");
    await tx.query(`update crm.onboarding_sessions set status = 'skipped', call_token_hash = null, updated_at = now()
      where status not in ('applied', 'calling', 'in_call')`);
    return c.json({ onboarding: await latest(tx) });
  }));

  // What the setup put in the CRM, in one read, for the web app's snapshot.
  org.get("/setup", (c) => inOrg(c, async (tx) => {
    const [fields, products, context, territories, me] = await Promise.all([
      tx.query(`select id, object_type, key, label, field_type, options, required, account_types, sort_order
        from crm.custom_field_defs where archived_at is null order by object_type, sort_order, label`),
      tx.query(`select p.id, p.sku, p.name, p.category, p.unit, p.archived_at,
          (select json_object_agg(pp.currency, pp.list_price) from crm.product_prices pp where pp.product_id = p.id) as prices
        from crm.products p order by p.name`),
      tx.query("select offering, icp, customer_segments, target_geography, competitors, internal_notes from crm.org_ai_context"),
      tx.query("select id, name, kind from crm.territories where archived_at is null order by name"),
      tx.query("select briefing_time, city, phone, timezone from crm.users where id = crm.current_app_user()"),
    ].map((q) => q.then((r) => r.rows)));
    return c.json({ fields, products, context: context?.[0] ?? null, territories, me: me?.[0] ?? null });
  }));

  // ---------- the voice service, during one call ----------
  app.use("/voice/*", async (c, next) => {
    const given = Buffer.from(c.req.header("x-voice-secret") ?? "");
    const want = Buffer.from(deps.voiceSecret ?? "");
    if (!deps.voiceSecret || given.length !== want.length || !timingSafeEqual(given, want)) return c.json({ error: "Not found." }, 404);
    await next();
  });

  /** The org and user a call token speaks for, or 404. */
  const forCall = async (c: Context) => {
    const id = parseId(c.req.param("id"));
    const token = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1];
    if (!token) throw notFound();
    const row = await deps.db.beforeOrg(async (tx) => (await tx.query<{ org_id: string; user_id: string; status: string }>(
      "select org_id, user_id, status from crm.onboarding_call_context($1, $2)", [id, hashToken(token)])).rows[0]);
    if (!row) throw notFound();
    return { id, status: row.status, ctx: { orgId: row.org_id, userId: row.user_id } };
  };

  app.get("/voice/onboarding/:id", async (c) => {
    const call = await forCall(c);
    return deps.db.inOrg(call.ctx, async (tx) => {
      const { rows: [r] } = await tx.query(`select o.name as company, o.industry, o.country, o.default_currency, o.timezone, o.date_format,
          o.number_format, o.working_days, o.week_start, o.domain, o.team_size, u.name as person, u.title as role, u.city,
          s.profile, s.draft, s.phone, s.status
        from crm.onboarding_sessions s join crm.organizations o on o.id = s.org_id join crm.users u on u.id = s.user_id
        where s.id = $1`, [call.id]);
      if (!r) throw notFound();
      return c.json({
        session: { id: call.id, status: r.status },
        person: { name: r.person, firstName: String(r.person || "").split(/\s+/)[0], role: r.role, city: r.city, phone: r.phone },
        // The org's name is a stand-in until they say it, so only a name they typed counts as known.
        company: { name: r.profile?.company === null ? null : r.company, industry: r.industry, domain: r.domain, teamSize: r.team_size, website: r.profile?.website ?? null },
        locale: { country: r.country, currency: r.default_currency?.trim(), timezone: r.timezone, dateFormat: r.date_format,
          numberFormat: r.number_format, workingDays: r.working_days, weekStart: r.week_start },
        draft: r.draft, sections: SECTION_NAMES,
      });
    });
  });

  app.put("/voice/onboarding/:id/draft/:section", async (c) => {
    const call = await forCall(c);
    if (call.status === "review") throw new HttpError(409, "The setup has already been read back; the call is ending.");
    const section = c.req.param("section");
    const value = parseSection(section, ((await c.req.json().catch(() => null)) as { value?: unknown } | null)?.value);
    return deps.db.inOrg(call.ctx, async (tx) => {
      // An object section merges, so Tayra can save the company's name, then the caller's role,
      // without the second save wiping the first. A list (account types, regions) is replaced whole.
      const { rows: [r] } = await tx.query<{ draft: Record<string, unknown> }>(`update crm.onboarding_sessions
        set draft = jsonb_set(draft, $2, case
              when jsonb_typeof($3::jsonb) = 'object' and jsonb_typeof(draft #> $2) = 'object' then (draft #> $2) || $3::jsonb
              else $3::jsonb end, true),
            status = 'in_call',
            call_started_at = coalesce(call_started_at, now()), updated_at = now()
        where id = $1 returning draft`, [call.id, [section], JSON.stringify(value)]);
      return c.json({ ok: true, saved: section, sections: Object.keys(r?.draft ?? {}) });
    });
  });

  const event = z.object({
    type: z.enum(["answered", "confirmed", "ended", "failed"]),
    transcript: z.array(z.object({ role: z.enum(["tayra", "user"]), text: z.string().max(4000), at: z.string().max(40).optional() })).max(2000).optional(),
    error: z.string().max(500).optional(),
  });

  app.post("/voice/onboarding/:id/events", async (c) => {
    const call = await forCall(c);
    const e = parse(event, await c.req.json().catch(() => null));
    return deps.db.inOrg(call.ctx, async (tx) => {
      const transcript = e.transcript ? JSON.stringify(e.transcript) : null;
      const { rows: [r] } = await tx.query<{ status: string }>(`update crm.onboarding_sessions set
          status = case
            when $2 = 'answered' and status = 'calling' then 'in_call'
            when $2 = 'confirmed' then 'review'
            when $2 = 'ended' and status in ('calling', 'in_call') then case when draft - 'locale' - 'headquarters' = '{}'::jsonb then 'no_answer' else 'review' end
            when $2 = 'failed' and status in ('calling', 'in_call') then case when draft - 'locale' - 'headquarters' = '{}'::jsonb then 'failed' else 'review' end
            else status end,
          call_started_at = case when $2 = 'answered' then coalesce(call_started_at, now()) else call_started_at end,
          call_ended_at = case when $2 in ('ended', 'failed') then now() else call_ended_at end,
          call_error = case when $2 = 'failed' then $4 else call_error end,
          transcript = coalesce($3::jsonb, transcript),
          updated_at = now()
        where id = $1 returning status`, [call.id, e.type, transcript, e.error ?? null]);
      return c.json({ status: r?.status });
    });
  });

  // ---------- helpers ----------
  /** The voice agent a person asked for: staff only, to compare agents. */
  function engineFor(identity: Identity, engine: Engine | undefined): Engine | null {
    if (!engine) return null;
    if (!isStaff(identity, deps.staffEmails)) throw new HttpError(403, "Only the Meerkats team can choose the voice agent.");
    return engine;
  }

  async function latest(tx: Tx) {
    const { rows } = await tx.query(`select ${SESSION_COLS} from crm.onboarding_sessions order by created_at desc limit 1`);
    return rows[0] ?? null;
  }

  /** Gives the session a fresh one-call token and asks the voice service to ring them. */
  async function callNow(ctx: OrgContext, sessionId: string, engine: Engine | null = null) {
    const token = randomBytes(32).toString("base64url");
    const phone = await deps.db.inOrg(ctx, async (tx) => {
      const { rows: [s] } = await tx.query<{ phone: string; status: string; call_attempts: number; consent_at: Date | null }>(
        "select phone, status, call_attempts, consent_at from crm.onboarding_sessions where id = $1 for update", [sessionId]);
      if (!s) throw notFound();
      if (s.status === "applied") throw new HttpError(409, "This setup has already been applied.");
      if (s.status === "calling" || s.status === "in_call") throw new HttpError(409, "Tayra is already calling.");
      if (s.call_attempts >= MAX_CALLS) throw new HttpError(429, "That's the most calls we can place for one setup. Finish it on the review screen.");
      if (!s.consent_at) await tx.query("update crm.onboarding_sessions set consent_at = now() where id = $1", [sessionId]);
      const error = deps.voice ? null : "Calls aren't switched on for this server yet.";
      await tx.query(`update crm.onboarding_sessions set status = $2, call_token_hash = $3, call_attempts = call_attempts + 1,
          call_error = $4, call_id = null, call_started_at = null, call_ended_at = null, engine = $5, updated_at = now() where id = $1`,
      [sessionId, error ? "failed" : "calling", error ? null : hashToken(token), error, engine]);
      return error ? null : s.phone;
    });
    if (!phone || !deps.voice) return;
    try {
      const { callId } = await deps.voice.placeCall({ sessionId, token, to: phone, engine });
      await deps.db.inOrg(ctx, (tx) => tx.query("update crm.onboarding_sessions set call_id = $2 where id = $1", [sessionId, callId]));
    } catch (err) {
      const message = err instanceof VoiceError ? err.message : "Couldn't place the call. Try again in a minute.";
      deps.log("onboarding call failed", { sessionId, error: String(err) });
      await deps.db.inOrg(ctx, (tx) => tx.query(`update crm.onboarding_sessions set status = 'failed', call_error = $2, call_token_hash = null,
        updated_at = now() where id = $1 and status = 'calling'`, [sessionId, message]));
    }
  }
}
