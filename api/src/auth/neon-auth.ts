// Copied from meeting_app/apps/api/src/auth/neon-auth.ts so the CRM and the meeting app sign
// people in the same way, against the same Neon Auth. Keep the two copies in step.

import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

/**
 * Talks to Neon Auth (Managed Better Auth) on behalf of the phone and desktop apps.
 *
 * Neon Auth keeps its session in a signed cookie and only accepts requests from a trusted
 * web origin, which native apps can't reliably manage. So the apps sign in through this
 * API instead: it calls Neon Auth server to server, hands the app the session cookie as an
 * opaque session key, and later swaps that key for Neon's short-lived signed token (JWT).
 * Users, passwords and sessions all stay in Neon Auth (the neon_auth schema).
 */

/** What a verified Neon Auth token says about the user. */
export interface AuthClaims {
  /** Neon Auth's user id (the token's sub). */
  authId: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
  /** When the token stops being valid. */
  expiresAt: Date;
}

export interface NeonSession {
  /** Opaque key the app keeps and sends back as `Authorization: Bearer <key>`. */
  sessionKey: string;
}

export class NeonAuthError extends Error {
  constructor(
    readonly status: number,
    /** Better Auth's error code, e.g. USER_ALREADY_EXISTS or INVALID_EMAIL_OR_PASSWORD. */
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface NeonAuthApi {
  /** Null when the branch requires a verified email: Neon Auth has emailed a code instead of signing them in. */
  signUp(input: { email: string; password: string; name: string }, clientIp?: string): Promise<NeonSession | null>;
  /** Fails with EMAIL_NOT_VERIFIED (403) until the email is verified. */
  signIn(input: { email: string; password: string }, clientIp?: string): Promise<NeonSession>;
  /** Checks the emailed code. A session if the branch signs people in after verifying, otherwise null. */
  verifyEmail(input: { email: string; otp: string }, clientIp?: string): Promise<NeonSession | null>;
  /** Emails a new verification code. */
  sendVerificationCode(email: string, clientIp?: string): Promise<void>;
  signOut(sessionKey: string): Promise<void>;
  /** Null when the session has ended (signed out, expired or revoked). */
  claimsForSession(sessionKey: string): Promise<AuthClaims | null>;
  /** Null unless the token is a valid, unexpired Neon Auth token for this branch. */
  verifyToken(jwt: string): Promise<AuthClaims | null>;
}

export interface NeonAuthOptions {
  /** The branch's Neon Auth URL, including its path (…/neondb/auth). */
  baseUrl: string;
  /** Sent as the Origin header; must be localhost or one of the branch's trusted domains. */
  origin: string;
  fetchImpl?: typeof fetch;
  /** Overrides the remote key set, for tests. */
  keys?: JWTVerifyGetKey;
  now?: () => Date;
}

export class NeonAuthClient implements NeonAuthApi {
  private readonly baseUrl: string;
  private readonly issuer: string;
  private readonly fetchImpl: typeof fetch;
  private readonly keys: JWTVerifyGetKey;

  constructor(private readonly opts: NeonAuthOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    // Managed Better Auth sets both iss and aud to the origin of the auth URL.
    this.issuer = new URL(this.baseUrl).origin;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.keys = opts.keys ?? createRemoteJWKSet(new URL(`${this.baseUrl}/.well-known/jwks.json`));
  }

  async signUp(input: { email: string; password: string; name: string }, clientIp?: string) {
    const { session, body } = await this.post("/sign-up/email", input, clientIp);
    if (session) return session;
    // With verification required, Neon Auth creates the user and emails a code, but starts no session.
    const user = (body as { user?: { emailVerified?: boolean } } | null)?.user;
    if (user && user.emailVerified === false) return null;
    throw new NeonAuthError(502, "NO_SESSION", "Neon Auth created the account but returned no session.");
  }

  async signIn(input: { email: string; password: string }, clientIp?: string) {
    const { session } = await this.post("/sign-in/email", input, clientIp);
    if (!session) throw new NeonAuthError(502, "NO_SESSION", "Neon Auth signed in but returned no session.");
    return session;
  }

  async verifyEmail(input: { email: string; otp: string }, clientIp?: string) {
    return (await this.post("/email-otp/verify-email", input, clientIp)).session;
  }

  async sendVerificationCode(email: string, clientIp?: string) {
    await this.post("/email-otp/send-verification-otp", { email, type: "email-verification" }, clientIp);
  }

  async signOut(sessionKey: string): Promise<void> {
    const cookie = decodeSessionKey(sessionKey);
    if (!cookie) return;
    const res = await this.fetchImpl(`${this.baseUrl}/sign-out`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: this.opts.origin, cookie },
      body: "{}",
    });
    if (!res.ok && res.status !== 401) throw await toError(res);
  }

  async claimsForSession(sessionKey: string): Promise<AuthClaims | null> {
    const cookie = decodeSessionKey(sessionKey);
    if (!cookie) return null;
    const res = await this.fetchImpl(`${this.baseUrl}/token`, { headers: { cookie, origin: this.opts.origin } });
    if (res.status === 401) return null;
    if (!res.ok) throw await toError(res);
    const { token } = (await res.json()) as { token?: string };
    return token ? this.verifyToken(token) : null;
  }

  async verifyToken(jwt: string): Promise<AuthClaims | null> {
    try {
      const { payload } = await jwtVerify(jwt, this.keys, {
        algorithms: ["EdDSA"],
        issuer: this.issuer,
        audience: this.issuer,
        currentDate: this.opts.now?.(),
      });
      if (typeof payload.sub !== "string" || typeof payload.email !== "string" || typeof payload.exp !== "number") return null;
      return {
        authId: payload.sub,
        email: payload.email.toLowerCase(),
        name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : null,
        emailVerified: payload.emailVerified === true,
        expiresAt: new Date(payload.exp * 1000),
      };
    } catch {
      return null;
    }
  }

  /** POSTs to Neon Auth; returns the session it started, if any, and the response body. */
  private async post(path: string, body: Record<string, string>, clientIp?: string): Promise<{ session: NeonSession | null; body: unknown }> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: this.opts.origin,
        // Neon Auth rate-limits sign-in attempts per address; pass the app's, not this server's.
        ...(clientIp ? { "x-forwarded-for": clientIp } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await toError(res);
    const cookie = sessionCookie(res.headers);
    return { session: cookie ? { sessionKey: encodeSessionKey(cookie) } : null, body: await res.json().catch(() => null) };
  }
}

/** The `name=value` of the session cookie in a Neon Auth response, if any. */
function sessionCookie(headers: Headers): string | null {
  const all = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers.get("set-cookie") ?? ""];
  for (const line of all) {
    const pair = line.split(";")[0]?.trim() ?? "";
    const name = pair.slice(0, pair.indexOf("="));
    if (name.endsWith("session_token") && pair.length > name.length + 1) return pair;
  }
  return null;
}

const KEY_PREFIX = "ns1.";

function encodeSessionKey(cookie: string): string {
  return KEY_PREFIX + Buffer.from(cookie, "utf8").toString("base64url");
}

/** The cookie inside a session key, or null if it isn't one of ours. */
export function decodeSessionKey(key: string): string | null {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const cookie = Buffer.from(key.slice(KEY_PREFIX.length), "base64url").toString("utf8");
  return /^[\w.-]*session_token=[^;\s]+$/.test(cookie) ? cookie : null;
}

async function toError(res: Response): Promise<NeonAuthError> {
  const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  return new NeonAuthError(res.status, body.code ?? `HTTP_${res.status}`, body.message ?? `Neon Auth answered ${res.status}.`);
}
