import type { ZodError } from "zod";

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly details?: unknown) {
    super(message);
  }
}

export const notFound = () => new HttpError(404, "Not found.");

export function invalid(err: ZodError): HttpError {
  return new HttpError(400, "Check the fields and try again.",
    err.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
}

/**
 * Turns a Postgres error into an answer for the caller. Row-level security refusals become
 * 403 or 404 without saying whether the row exists in another organization.
 */
export function fromPg(err: unknown): HttpError | null {
  const e = err as { code?: string; message?: string; detail?: string; constraint?: string };
  if (typeof e?.code !== "string") return null;
  const msg = (e.message ?? "").replace(/^[a-z_]+: /, "");
  switch (e.code) {
    case "42501": return new HttpError(403, "You can't make that change.");
    case "23503": return new HttpError(400, "That refers to a record that doesn't exist.");
    case "23505": return new HttpError(409, "That already exists.");
    case "23502": return new HttpError(400, "A required field is missing.");
    case "22P02": case "22007": case "22008": case "22003": case "23514":
      if (/stage gate not met/.test(e.message ?? "")) {
        const missing = (e.message ?? "").replace(/^.*stage gate not met: /, "");
        return new HttpError(422, "This deal can't move to that stage yet.", safeJson(missing));
      }
      return new HttpError(400, "A value isn't valid.");
    case "22023": return new HttpError(400, msg || "A value isn't valid.");
    case "P0002": return new HttpError(404, msg || "Not found.");
    case "54000": return new HttpError(403, msg || "Limit reached.");
    case "P0001": return new HttpError(422, msg);   // business rule raised by a trigger
    default: return null;
  }
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}
