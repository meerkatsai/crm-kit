import { createHash } from "node:crypto";
import type { NeonAuthApi } from "./neon-auth.js";

/** A signed-in person, as Neon Auth vouches for them. Not tied to any organization. */
export interface Identity {
  /** Neon Auth's user id (the token's sub). Stored as crm.users.auth_user_id. */
  authId: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
}

interface Cached {
  identity: Identity;
  expiresAt: number;
}

const EARLY_MS = 60_000;
const MAX_CACHED = 5_000;

/**
 * Resolves `Authorization: Bearer <credential>` to an identity. The credential is either a
 * session key from signing in through this API or a Neon Auth JWT. Each is checked with
 * Neon Auth at most once per token lifetime; signing out forgets it at once.
 */
export class Identities {
  private readonly cache = new Map<string, Cached>();

  constructor(private readonly neonAuth: NeonAuthApi | undefined, private readonly now: () => Date = () => new Date()) {}

  async resolve(credential: string): Promise<Identity | null> {
    if (!this.neonAuth) return null;
    const key = cacheKey(credential);
    const now = this.now().getTime();
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt - EARLY_MS > now) return hit.identity;
    this.cache.delete(key);

    const claims = looksLikeJwt(credential)
      ? await this.neonAuth.verifyToken(credential)
      : await this.neonAuth.claimsForSession(credential);
    if (!claims || claims.expiresAt.getTime() <= now) return null;
    const identity: Identity = { authId: claims.authId, email: claims.email, name: claims.name, emailVerified: claims.emailVerified };
    if (this.cache.size >= MAX_CACHED) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { identity, expiresAt: claims.expiresAt.getTime() });
    return identity;
  }

  forget(credential: string): void {
    this.cache.delete(cacheKey(credential));
  }
}

export function bearerToken(req: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  return match ? match[1]! : null;
}

function looksLikeJwt(token: string): boolean {
  return token.startsWith("eyJ") && token.split(".").length === 3;
}

/** Credentials are kept in memory only as hashes. */
function cacheKey(credential: string): string {
  return createHash("sha256").update(credential).digest("base64url");
}
