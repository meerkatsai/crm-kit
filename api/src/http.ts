import { createHash } from "node:crypto";
import { z } from "zod";
import type { Tx } from "./db.js";
import { HttpError, invalid, notFound } from "./errors.js";

const uuid = z.uuid();

/** Checks the signed-in user's role grant and the org ceiling for a permission. */
export async function requirePermission(tx: Tx, key: string): Promise<void> {
  const { rows } = await tx.query<{ effect: string }>(
    "select crm.permission_effect(crm.current_app_user(), $1)::text as effect", [key]);
  const effect = rows[0]?.effect;
  if (effect === "allow") return;
  if (effect === "approve") throw new HttpError(403, "This needs approval in Human Command.", { permission: key, effect });
  throw new HttpError(403, "Your role doesn't allow this.", { permission: key });
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) throw invalid(r.error);
  return r.data;
}

export function parseId(value: string | undefined): string {
  if (!value || !uuid.safeParse(value).success) throw notFound();
  return value;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
