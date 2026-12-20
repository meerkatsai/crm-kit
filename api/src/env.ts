import { z } from "zod";

const schema = z.object({
  /** A LOGIN role granted crm_app (db/create-login-role.mjs). Never the owner: it bypasses RLS. */
  DATABASE_URL: z.url(),
  /** The Neon Auth URL of the branch, including its path (…/neondb/auth). Same as the meeting app's. */
  NEON_AUTH_BASE_URL: z.url().optional(),
  /** Origin sent to Neon Auth; must be one of its trusted domains (this API's public origin). */
  NEON_AUTH_ORIGIN: z.url().optional(),
  /** Comma-separated browser origins allowed to call the API (the CRM web app). */
  CORS_ORIGINS: z.string().default(""),
  PORT: z.coerce.number().int().default(8080),
  /** How many organizations one person may own through self-serve sign-up. */
  MAX_OWNED_ORGS: z.coerce.number().int().min(1).default(5),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new Error("Invalid configuration: " + parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  if (parsed.data.NEON_AUTH_BASE_URL && !parsed.data.NEON_AUTH_ORIGIN) {
    throw new Error("Invalid configuration: NEON_AUTH_ORIGIN is required with NEON_AUTH_BASE_URL");
  }
  return parsed.data;
}
