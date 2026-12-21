import type { Hono } from "hono";
import type { Vars } from "./app.js";
import type { Identity } from "./auth/identity.js";
import type { Db } from "./db.js";
import { notFound } from "./errors.js";
import { parseId } from "./http.js";
import { VoiceError, type VoiceService } from "./onboarding/voice.js";

// Meerkats staff: pages that look across organizations, for people whose verified email is in
// STAFF_EMAILS. Everyone else gets a plain 404, so the routes don't show up for customers.

/**
 * Staff: a verified email on the list, or at a domain on it ("@meerkats.ai"). The list comes from this
 * server's settings, never the request.
 */
export function isStaff(identity: Identity, staffEmails: ReadonlySet<string>): boolean {
  if (!identity.emailVerified) return false;
  const email = identity.email.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  return at > 0 && (staffEmails.has(email) || staffEmails.has(email.slice(at)));
}

export function mountStaff(authed: Hono<{ Variables: Vars }>, deps: { db: Db; staffEmails: ReadonlySet<string>; voice?: VoiceService }) {
  authed.use("/staff/*", async (c, next) => {
    if (!isStaff(c.get("identity"), deps.staffEmails)) throw notFound();
    await next();
  });

  /** The voice agents a staff member can pick for a test call: those with their keys set. */
  authed.get("/staff/voice-engines", async (c) => {
    if (!deps.voice?.engines) return c.json({ default: null, engines: [] });
    try { return c.json(await deps.voice.engines()); }
    catch (err) { return c.json({ default: null, engines: [], error: err instanceof VoiceError ? err.message : "Couldn't reach the calling service." }); }
  });

  /** Onboarding calls across all organizations, newest first. */
  authed.get("/staff/onboarding", async (c) => {
    const limit = Math.min(Math.max(Number(c.req.query("limit")) || 200, 1), 500);
    const rows = await deps.db.beforeOrg(async (tx) =>
      (await tx.query("select * from crm.staff_onboarding_sessions($1)", [limit])).rows);
    return c.json({ sessions: rows });
  });

  /** One call: the transcript, what Tayra saved, and how it ended. */
  authed.get("/staff/onboarding/:id", async (c) => {
    const id = parseId(c.req.param("id"));
    const row = await deps.db.beforeOrg(async (tx) =>
      (await tx.query("select * from crm.staff_onboarding_session($1)", [id])).rows[0]);
    if (!row) throw notFound();
    return c.json({ session: row });
  });
}
