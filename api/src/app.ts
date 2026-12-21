import { randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { bearerToken, type Identities, type Identity } from "./auth/identity.js";
import { NeonAuthError, type NeonAuthApi } from "./auth/neon-auth.js";
import type { Db, OrgContext, Tx } from "./db.js";
import { fromPg, HttpError, notFound } from "./errors.js";
import { hashToken, parse, parseId, requirePermission } from "./http.js";
import { mountOnboarding } from "./onboarding/routes.js";
import type { VoiceService } from "./onboarding/voice.js";
import type { Website } from "./onboarding/website.js";
import { RESOURCES, type Resource } from "./routes/resources.js";
import { isStaff, mountStaff } from "./staff.js";

export interface AppDeps {
  db: Db;
  identities: Identities;
  neonAuth?: NeonAuthApi;
  corsOrigins: string[];
  maxOwnedOrgs: number;
  /** Places Tayra's onboarding calls; without it, onboarding works but offers no call. */
  voice?: VoiceService;
  /** Shared with the voice service; it sends this on every /voice request. */
  voiceSecret?: string;
  /** Meerkats staff, by verified email (lowercase): they can open the staff pages across all orgs. */
  staffEmails?: ReadonlySet<string>;
  /** For tests: stands in for the company-website lookup. */
  lookUpWebsite?: (domain: string) => Promise<Website | null>;
  log?: (message: string, fields?: Record<string, unknown>) => void;
}

export type Vars = { identity: Identity; ctx: OrgContext & { role: string | null } };

const uuid = z.uuid();
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export function createApp(deps: AppDeps) {
  const app = new Hono<{ Variables: Vars }>();
  const log = deps.log ?? (() => undefined);
  const staffEmails = deps.staffEmails ?? new Set<string>();

  if (deps.corsOrigins.length) {
    app.use("*", cors({ origin: deps.corsOrigins, allowHeaders: ["authorization", "content-type"], maxAge: 600 }));
  }

  app.onError((err, c) => {
    const http = err instanceof HttpError ? err : fromPg(err);
    if (http) return c.json({ error: http.message, ...(http.details ? { details: http.details } : {}) }, http.status as 400);
    log("unhandled error", { path: c.req.path, error: err instanceof Error ? err.message : String(err) });
    return c.json({ error: "Something went wrong. Try again." }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  // -------------------------------------------------------------------------
  // Sign-in, through Neon Auth (the same accounts as the meeting app)
  // -------------------------------------------------------------------------
  const signUp = z.object({ email, password: z.string().min(8).max(128), name: z.string().trim().min(1).max(120) });
  const signIn = z.object({ email, password: z.string().min(1).max(128) });

  const verify = z.object({ email, code: z.string().trim().regex(/^\d{4,10}$/, "Enter the code from the email.") });

  app.post("/auth/sign-up", async (c) => {
    const body = parse(signUp, await c.req.json().catch(() => null));
    const result = await authCall(() => needNeonAuth().signUp(body, clientIp(c)));
    // Verification required: a code is on its way, and there is no session until it is entered.
    return result ? c.json({ session: result.sessionKey }, 201) : c.json({ verify: true, email: body.email }, 202);
  });
  app.post("/auth/sign-in", async (c) => {
    const body = parse(signIn, await c.req.json().catch(() => null));
    return c.json({ session: (await authCall(() => needNeonAuth().signIn(body, clientIp(c)))).sessionKey });
  });
  app.post("/auth/verify-email", async (c) => {
    const body = parse(verify, await c.req.json().catch(() => null));
    const result = await authCall(() => needNeonAuth().verifyEmail({ email: body.email, otp: body.code }, clientIp(c)));
    return c.json(result ? { session: result.sessionKey } : { verified: true });
  });
  app.post("/auth/resend-code", async (c) => {
    const body = parse(z.object({ email }), await c.req.json().catch(() => null));
    await authCall(() => needNeonAuth().sendVerificationCode(body.email, clientIp(c)));
    // The same answer whether or not there is an account, so this can't be used to find out.
    return c.json({ ok: true });
  });
  app.post("/auth/sign-out", async (c) => {
    const credential = bearerToken(c.req.raw);
    if (credential) {
      deps.identities.forget(credential);
      await deps.neonAuth?.signOut(credential).catch((err) => log("sign-out at Neon Auth failed", { error: String(err) }));
    }
    return c.json({ ok: true });
  });

  async function authCall<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (err instanceof NeonAuthError) {
        if (err.code === "EMAIL_NOT_VERIFIED") {
          throw new HttpError(403, "Verify your email to sign in. We've emailed you a code.", { verify: true });
        }
        if (/OTP|CODE/.test(err.code) && err.code !== "TOO_MANY_ATTEMPTS") {
          throw new HttpError(400, /EXPIRED/.test(err.code) ? "That code has expired. Send a new one." : "That code isn't right. Check the email and try again.");
        }
        if (err.code === "TOO_MANY_ATTEMPTS") throw new HttpError(429, "Too many tries. Send a new code.");
        const status = err.status === 422 || err.code.startsWith("USER_ALREADY") ? 409
          : err.status === 401 || err.code.startsWith("INVALID") ? 401 : err.status === 429 ? 429 : 400;
        throw new HttpError(status, status === 409 ? "There's already an account with this email. Sign in instead."
          : status === 401 ? "That email and password don't match." : status === 429 ? "Too many attempts. Wait a minute."
          : err.message);
      }
      throw err;
    }
  }

  function needNeonAuth(): NeonAuthApi {
    if (!deps.neonAuth) throw new HttpError(503, "Sign-in isn't set up on this server.");
    return deps.neonAuth;
  }

  // -------------------------------------------------------------------------
  // Everything below needs a signed-in person
  // -------------------------------------------------------------------------
  const authed = new Hono<{ Variables: Vars }>();
  authed.use("*", async (c, next) => {
    const credential = bearerToken(c.req.raw);
    const identity = credential ? await deps.identities.resolve(credential).catch((err) => {
      log("identity check failed", { error: String(err) });
      return null;
    }) : null;
    if (!identity) return c.json({ error: "Sign in to continue." }, 401);
    c.set("identity", identity);
    await next();
  });

  /** The orgs this person belongs to, and their user and role in each. */
  const memberships = (identity: Identity) =>
    deps.db.beforeOrg(async (tx) =>
      (await tx.query<{ org_id: string; org_name: string; user_id: string; role_key: string | null }>(
        "select org_id, org_name, user_id, role_key from crm.memberships_for($1)", [identity.authId])).rows);

  authed.get("/me", async (c) => {
    const identity = c.get("identity");
    const orgs = await memberships(identity);
    return c.json({
      identity: { email: identity.email, name: identity.name, staff: isStaff(identity, staffEmails) },
      /** Whether this server can place Tayra's onboarding calls. */
      calls: !!deps.voice,
      organizations: orgs.map((m) => ({ id: m.org_id, name: m.org_name, userId: m.user_id, role: m.role_key })),
    });
  });

  // Self-serve: anyone signed in can create an organization and becomes its owner.
  authed.post("/orgs", async (c) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(200) }), await c.req.json().catch(() => null));
    const identity = c.get("identity");
    const org = await deps.db.beforeOrg(async (tx) => {
      const { rows } = await tx.query<{ id: string }>("select crm.provision_org($1, $2, $3, $4, $5) as id",
        [identity.authId, identity.email, identity.name ?? "", name, deps.maxOwnedOrgs]);
      return (await tx.query("select id, name, created_at from crm.organizations where id = $1", [rows[0]!.id])).rows[0];
    });
    log("organization created", { orgId: org.id });
    return c.json({ organization: org }, 201);
  });

  // Redeem an invitation link: joins the org that sent it, as the invited email only.
  authed.post("/invitations/accept", async (c) => {
    const { token } = parse(z.object({ token: z.string().min(20).max(200) }), await c.req.json().catch(() => null));
    const identity = c.get("identity");
    // An invitation is matched by email, so the email must be proven to be theirs.
    if (!identity.emailVerified) throw new HttpError(403, "Verify your email before accepting an invitation.", { verify: true });
    const orgId = await deps.db.beforeOrg(async (tx) => (await tx.query<{ id: string }>(
      "select crm.accept_invitation($1, $2, $3, $4) as id",
      [hashToken(token), identity.authId, identity.email, identity.name ?? ""])).rows[0]!.id)
      .catch((err) => {
        if ((err as { code?: string }).code === "42501") {
          throw new HttpError(403, "This invitation was sent to a different email. Sign in with that email to accept it.");
        }
        throw err;
      });
    return c.json({ organizationId: orgId });
  });

  // -------------------------------------------------------------------------
  // Inside one organization: /orgs/:orgId/...
  // The org comes from the URL, but only counts if this person is an active member of it.
  // -------------------------------------------------------------------------
  const org = new Hono<{ Variables: Vars }>();
  org.use("*", async (c, next) => {
    const orgId = c.req.param("orgId");
    if (!orgId || !uuid.safeParse(orgId).success) return c.json({ error: "Not found." }, 404);
    await next();
  });

  /** Runs fn as the caller's user in the URL's org, in one transaction; 403 if not a member. */
  const inOrg = async <T>(c: Context<{ Variables: Vars }>, fn: (tx: Tx) => Promise<T>): Promise<T> => {
    const orgId = c.req.param("orgId")!;
    const result = await deps.db.asMember(c.get("identity").authId, orgId, (tx, member) => {
      c.set("ctx", { orgId, userId: member.userId, role: member.role });
      return fn(tx).then((value) => ({ value }));
    });
    if (!result) throw new HttpError(403, "You're not a member of this organization.");
    return result.value;
  };

  org.get("/", (c) => inOrg(c, async (tx) => {
    const [o] = (await tx.query(`select id, name, industry, default_currency, timezone, country, date_format, number_format,
        working_days, week_start, domain, website, headquarters, sales_regions, visit_label, team_size, deals_enabled,
        discount_approval_pct, onboarded_at, created_at,
        (select json_build_object('id', s.id, 'status', s.status) from crm.onboarding_sessions s order by s.created_at desc limit 1) as onboarding
      from crm.organizations`)).rows;
    const [me] = (await tx.query("select id, name, email, title, role_id, manager_id from crm.users where id = crm.current_app_user()")).rows;
    const perms = (await tx.query<{ key: string; effect: string }>(
      "select key, crm.permission_effect(crm.current_app_user(), key)::text as effect from crm.permissions order by key")).rows;
    return c.json({
      organization: o, me, role: c.get("ctx").role,
      permissions: Object.fromEntries(perms.filter((p) => p.effect !== "deny").map((p) => [p.key, p.effect])),
    });
  }));

  org.get("/members", (c) => inOrg(c, async (tx) => {
    await requirePermission(tx, "teammates.view");
    const { rows } = await tx.query(`select u.id, u.name, u.email, u.title, u.manager_id, u.status, r.key as role
      from crm.users u left join crm.roles r on r.id = u.role_id order by u.name`);
    return c.json({ members: rows });
  }));

  org.post("/invitations", async (c) => {
    const body = parse(z.object({ email, role: z.enum(["admin", "manager", "member"]).default("member"), managerId: uuid.optional() }),
      await c.req.json().catch(() => null));
    const token = randomBytes(32).toString("base64url");
    const invitation = await inOrg(c, async (tx) => {
      await requirePermission(tx, "admin.team");
      const { rows } = await tx.query(`insert into crm.invitations (email, role_id, manager_id, invited_by, token_hash)
        select $1, r.id, $3, crm.current_app_user(), $4 from crm.roles r where r.key = $2
        returning id, email, expires_at`, [body.email, body.role, body.managerId ?? null, hashToken(token)]);
      return rows[0];
    });
    // The token is shown once; only its hash is stored. Send it to the invitee as a link.
    return c.json({ invitation, token }, 201);
  });

  org.get("/pipelines", (c) => inOrg(c, async (tx) => {
    await requirePermission(tx, "deals.view");
    const { rows } = await tx.query(`select p.id, p.name, p.description, p.is_default,
        coalesce(json_agg(json_build_object('id', s.id, 'name', s.name, 'sort_order', s.sort_order, 'kind', s.kind,
          'probability', s.probability, 'gate', s.gate) order by s.sort_order) filter (where s.id is not null), '[]') as stages
      from crm.pipelines p left join crm.pipeline_stages s on s.pipeline_id = p.id
      where p.archived_at is null group by p.id order by p.is_default desc, p.name`);
    return c.json({ pipelines: rows });
  }));

  org.get("/activities", (c) => inOrg(c, async (tx) => {
    await requirePermission(tx, "deals.view");
    const filters = pickFilters(c, ["deal_id", "company_id", "contact_id", "lead_id"]);
    const limit = Math.min(Number(c.req.query("limit") ?? 50) || 50, 500);
    const where = filters.map(([k], i) => `${k} = $${i + 1}`);
    const { rows } = await tx.query(`select * from crm.activities ${where.length ? "where " + where.join(" and ") : ""}
      order by created_at desc limit ${limit}`, filters.map(([, v]) => v));
    return c.json({ activities: rows });
  }));

  // Moving a deal between stages runs the stage gate; a 422 lists what is missing.
  org.post("/deals/:id/stage", async (c) => {
    const id = parseId(c.req.param("id"));
    const { stageId, lostReason } = parse(z.object({ stageId: uuid, lostReason: z.string().trim().max(500).optional() }),
      await c.req.json().catch(() => null));
    return inOrg(c, async (tx) => {
      await requirePermission(tx, "deals.edit");
      const { rows } = await tx.query(`update crm.deals set stage_id = $2, lost_reason = coalesce($3, lost_reason)
        where id = $1 and archived_at is null returning *`, [id, stageId, lostReason ?? null]);
      if (!rows[0]) throw notFound();
      return c.json({ deal: rows[0] });
    });
  });

  // A deal's buying committee: which contacts are involved and in what role. Stage gates read it.
  org.get("/deal-contacts", (c) => inOrg(c, async (tx) => {
    await requirePermission(tx, "deals.view");
    const filters = pickFilters(c, ["deal_id", "contact_id"]);
    const where = filters.map(([k], i) => `${k} = $${i + 1}`);
    const { rows } = await tx.query(`select deal_id, contact_id, role_key, influence, stance, is_primary, last_engaged_at, notes
      from crm.deal_contacts ${where.length ? "where " + where.join(" and ") : ""}`, filters.map(([, v]) => v));
    return c.json({ deal_contacts: rows });
  }));

  const dealContact = z.strictObject({
    role_key: z.string().trim().max(50).nullable(),
    influence: z.enum(["low", "medium", "high"]).nullable(),
    stance: z.enum(["supporter", "neutral", "skeptic", "blocker", "unknown"]),
    is_primary: z.boolean(),
    last_engaged_at: z.iso.datetime({ offset: true }).nullable(),
    notes: z.string().trim().max(2000).nullable(),
  }).partial();

  org.put("/deals/:id/contacts/:contactId", async (c) => {
    const dealId = parseId(c.req.param("id")), contactId = parseId(c.req.param("contactId"));
    const body = parse(dealContact, await c.req.json().catch(() => null)) as Record<string, unknown>;
    const keys = Object.keys(body).filter((k) => body[k] !== undefined);
    return inOrg(c, async (tx) => {
      await requirePermission(tx, "deals.edit");
      const cols = ["deal_id", "contact_id", ...keys];
      const { rows } = await tx.query(`insert into crm.deal_contacts (${cols.join(", ")})
        values (${cols.map((_, i) => `$${i + 1}`).join(", ")})
        on conflict (deal_id, contact_id) do update set ${keys.length ? keys.map((k) => `${k} = excluded.${k}`).join(", ") : "deal_id = excluded.deal_id"}
        returning deal_id, contact_id, role_key, influence, stance, is_primary, last_engaged_at, notes`,
        [dealId, contactId, ...keys.map((k) => body[k])]);
      return c.json({ deal_contact: rows[0] });
    });
  });

  org.delete("/deals/:id/contacts/:contactId", (c) => inOrg(c, async (tx) => {
    await requirePermission(tx, "deals.edit");
    const { rowCount } = await tx.query("delete from crm.deal_contacts where deal_id = $1 and contact_id = $2",
      [parseId(c.req.param("id")), parseId(c.req.param("contactId"))]);
    if (!rowCount) throw notFound();
    return c.json({ ok: true });
  }));

  mountOnboarding(app, authed, org, inOrg, { db: deps.db, voice: deps.voice, voiceSecret: deps.voiceSecret,
    maxOwnedOrgs: deps.maxOwnedOrgs, lookUpWebsite: deps.lookUpWebsite, staffEmails, log });

  for (const r of RESOURCES) mountResource(org, r);
  mountStaff(authed, { db: deps.db, staffEmails, voice: deps.voice });

  authed.route("/orgs/:orgId", org);
  app.route("/", authed);
  return app;

  // -------------------------------------------------------------------------
  function mountResource(router: Hono<{ Variables: Vars }>, r: Resource) {
    // A client may choose the id of a record it creates (a UUID), so it can work with the record
    // before the server answers. Row-level security still decides which org the row lands in.
    const createSchema = r.fields.extend({ id: uuid.optional() }).partial().superRefine((v, ctx) => {
      for (const f of r.required) {
        if ((v as Record<string, unknown>)[f] === undefined) ctx.addIssue({ code: "custom", path: [f], message: "Required" });
      }
    });
    const updateSchema = r.fields.partial();
    const cols = (row: Record<string, unknown>) => Object.keys(row).filter((k) => row[k] !== undefined);

    router.get(`/${r.path}`, (c) => inOrg(c, async (tx) => {
      await requirePermission(tx, r.perms.view);
      const filters = pickFilters(c, r.filters);
      const where = filters.map(([k], i) => `${k} = $${i + 1}`);
      const params: unknown[] = filters.map(([, v]) => v);
      if (r.softDelete && c.req.query("include_archived") !== "true") where.push("archived_at is null");
      const q = c.req.query("q");
      if (r.search && q) { params.push(`%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%`); where.push(`${r.search} ilike $${params.length}`); }
      const limit = Math.min(Number(c.req.query("limit") ?? 100) || 100, 500);
      const offset = Math.max(Number(c.req.query("offset") ?? 0) || 0, 0);
      const { rows } = await tx.query(`select * from crm.${r.table} ${where.length ? "where " + where.join(" and ") : ""}
        order by ${r.order} limit ${limit} offset ${offset}`, params);
      return c.json({ [r.path]: rows });
    }));

    router.get(`/${r.path}/:id`, (c) => inOrg(c, async (tx) => {
      await requirePermission(tx, r.perms.view);
      const { rows } = await tx.query(`select * from crm.${r.table} where id = $1`, [parseId(c.req.param("id"))]);
      if (!rows[0]) throw notFound();
      return c.json({ [singular(r.path)]: rows[0] });
    }));

    router.post(`/${r.path}`, async (c) => {
      const body = parse(createSchema, await c.req.json().catch(() => null)) as Record<string, unknown>;
      return inOrg(c, async (tx) => {
        await requirePermission(tx, r.perms.edit);
        const me = c.get("ctx").userId;
        if (r.defaultToMe && body[r.defaultToMe] === undefined) body[r.defaultToMe] = me;
        if (r.alwaysMe) body[r.alwaysMe] = me;
        if (r.needsTarget && !["lead_id", "deal_id", "company_id", "contact_id"].some((k) => body[k])) {
          throw new HttpError(400, "Attach it to a deal, company, contact or lead.");
        }
        const keys = cols(body);
        const { rows } = await tx.query(`insert into crm.${r.table} (${keys.join(", ")})
          values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, keys.map((k) => toParam(body[k])));
        return c.json({ [singular(r.path)]: rows[0] }, 201);
      });
    });

    router.patch(`/${r.path}/:id`, async (c) => {
      const id = parseId(c.req.param("id"));
      const body = parse(updateSchema, await c.req.json().catch(() => null)) as Record<string, unknown>;
      if (r.alwaysMe) delete body[r.alwaysMe];
      const keys = cols(body);
      if (!keys.length) throw new HttpError(400, "Nothing to change.");
      return inOrg(c, async (tx) => {
        await requirePermission(tx, r.perms.edit);
        const { rows } = await tx.query(`update crm.${r.table} set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}
          where id = $1 ${r.softDelete ? "and archived_at is null" : ""} returning *`, [id, ...keys.map((k) => toParam(body[k]))]);
        if (!rows[0]) throw notFound();
        return c.json({ [singular(r.path)]: rows[0] });
      });
    });

    router.delete(`/${r.path}/:id`, (c) => inOrg(c, async (tx) => {
      await requirePermission(tx, r.perms.remove);
      const id = parseId(c.req.param("id"));
      const { rowCount } = r.softDelete
        ? await tx.query(`update crm.${r.table} set archived_at = now() where id = $1 and archived_at is null`, [id])
        : await tx.query(`delete from crm.${r.table} where id = $1`, [id]);
      if (!rowCount) throw notFound();
      return c.json({ ok: true });
    }));
  }
}

function pickFilters(c: Context, allowed: string[]): [string, string][] {
  return allowed.flatMap((k) => {
    const v = c.req.query(k);
    return v === undefined ? [] : [[k, v] as [string, string]];
  });
}

/** jsonb columns take objects; pg sends JS arrays as Postgres arrays, which is what text[] wants. */
function toParam(v: unknown): unknown {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v;
}

function singular(path: string): string {
  return path.endsWith("ies") ? path.slice(0, -3) + "y" : path.replace(/s$/, "");
}


function clientIp(c: Context): string | undefined {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
}
