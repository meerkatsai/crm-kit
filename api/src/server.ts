import { serve } from "@hono/node-server";
import pg from "pg";
import { createApp } from "./app.js";
import { Identities } from "./auth/identity.js";
import { NeonAuthClient } from "./auth/neon-auth.js";
import { Db } from "./db.js";
import { HttpVoiceService } from "./onboarding/voice.js";
import { loadEnv } from "./env.js";

const env = loadEnv();
const log = (message: string, fields?: Record<string, unknown>) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), message, ...fields }));

const db = new Db(new pg.Pool({ connectionString: env.DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 }));
await db.assertSafeRole();

const neonAuth = env.NEON_AUTH_BASE_URL
  ? new NeonAuthClient({ baseUrl: env.NEON_AUTH_BASE_URL, origin: env.NEON_AUTH_ORIGIN! })
  : undefined;
if (!env.VOICE_SERVICE_URL) log("VOICE_SERVICE_URL is not set: onboarding works, but Tayra can't call");
if (!neonAuth) log("NEON_AUTH_BASE_URL is not set: sign-in is off and every request gets 401");

const app = createApp({
  db,
  identities: new Identities(neonAuth),
  neonAuth,
  corsOrigins: env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  maxOwnedOrgs: env.MAX_OWNED_ORGS,
  voice: env.VOICE_SERVICE_URL ? new HttpVoiceService({ baseUrl: env.VOICE_SERVICE_URL, secret: env.VOICE_SHARED_SECRET! }) : undefined,
  voiceSecret: env.VOICE_SHARED_SECRET,
  staffEmails: new Set(env.STAFF_EMAILS.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)),
  log,
});

serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => log("crm-api listening", { port }));
