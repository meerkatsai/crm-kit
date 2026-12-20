import pg from "pg";

/** Who a request acts as inside one organization. */
export interface OrgContext {
  orgId: string;
  userId: string;
}

export type Tx = pg.PoolClient;

/**
 * Every query runs in a transaction that first tells Postgres which org and user it is for
 * (crm.set_request_context). Row-level security does the rest: a query here can only ever
 * see and change that org's rows, whatever its SQL says.
 */
export class Db {
  constructor(private readonly pool: pg.Pool) {}

  /**
   * The database that holds an org's data. One shared database today; an org that needs a
   * dedicated Neon project gets routed here, and nothing else in the API changes.
   */
  forOrg(_orgId: string): pg.Pool {
    return this.pool;
  }

  /** Runs fn in one transaction scoped to the org and user. */
  inOrg<T>(ctx: OrgContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.transaction(this.forOrg(ctx.orgId), async (tx) => {
      await tx.query("select crm.set_request_context($1, $2)", [ctx.orgId, ctx.userId]);
      return fn(tx);
    });
  }

  /**
   * Runs fn in one transaction scoped to the org, as the signed-in person's user in it.
   * Membership is checked inside the same transaction that does the work, so a member removed
   * a moment ago is refused, and the check costs one round trip. Returns null if the person
   * is not an active member of the org.
   */
  asMember<T>(authId: string, orgId: string, fn: (tx: Tx, member: { userId: string; role: string | null }) => Promise<T>): Promise<T | null> {
    return this.transaction(this.forOrg(orgId), async (tx) => {
      const { rows } = await tx.query<{ user_id: string; role_key: string | null }>(
        `select m.user_id, m.role_key, crm.set_request_context(m.org_id, m.user_id)
         from crm.memberships_for($1) m where m.org_id = $2`, [authId, orgId]);
      const m = rows[0];
      return m ? fn(tx, { userId: m.user_id, role: m.role_key }) : null;
    });
  }

  /**
   * Runs fn before any org is chosen: listing memberships, creating an org, accepting an
   * invitation. Only the crm.* functions built for that can return anything here; every
   * table returns zero rows without an org in the context.
   */
  beforeOrg<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.transaction(this.pool, fn);
  }

  /**
   * Refuses to run as a role that could see across organizations. Called at startup.
   * The login role must be granted crm_app, must not bypass RLS, and must not be an admin
   * of the Neon project (roles made in the Neon console join neon_superuser).
   */
  async assertSafeRole(): Promise<void> {
    const { rows } = await this.pool.query(`
      select current_user as role, r.rolbypassrls as bypass, r.rolsuper as super,
             pg_has_role(current_user, 'crm_app', 'usage') as app,
             exists (select 1 from pg_roles s where s.rolname = 'neon_superuser'
                     and pg_has_role(current_user, s.oid, 'member')) as neon_admin
      from pg_roles r where r.rolname = current_user`);
    const r = rows[0];
    const problems = [
      r?.bypass && "it bypasses row-level security",
      r?.super && "it is a superuser",
      !r?.app && "it is not granted crm_app",
      r?.neon_admin && "it is a member of neon_superuser",
    ].filter(Boolean);
    if (problems.length) {
      throw new Error(`Refusing to start: database role ${r?.role} is unsafe for a multi-organization API (${problems.join(", ")}). ` +
        "Connect as a login role made with db/create-login-role.mjs.");
    }
  }

  end(): Promise<void> {
    return this.pool.end();
  }

  private async transaction<T>(pool: pg.Pool, fn: (tx: Tx) => Promise<T>): Promise<T> {
    const tx = await pool.connect();
    try {
      await tx.query("begin");
      const result = await fn(tx);
      await tx.query("commit");
      return result;
    } catch (err) {
      await tx.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      tx.release();
    }
  }
}
