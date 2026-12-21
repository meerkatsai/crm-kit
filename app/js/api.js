// Talks to crm-api. Holds the sign-in session and the chosen organization for this browser.
// Every org-scoped call goes to /orgs/<org>/..., and the server checks membership on each one.

const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
/** The API this page talks to: ?api=<url> once to override (remembered), else local dev or the deployed API. */
export const API_URL = (() => {
  const q = new URLSearchParams(location.search).get("api");
  if (q) try { localStorage.setItem("fieldcrm.api", q); } catch {}
  return (q || localStorage.getItem("fieldcrm.api") || (LOCAL ? "http://localhost:8787" : "https://crm-api-p5jg.onrender.com")).replace(/\/$/, "");
})();

const K = { session: "fieldcrm.session", org: "fieldcrm.org", mode: "fieldcrm.mode" };
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };

export const session = () => get(K.session);
export const orgId = () => get(K.org);
export const setOrg = (id) => set(K.org, id);
/** "demo" keeps the built-in sample data in this browser; anything else means the server. */
export const mode = () => get(K.mode);
export const setMode = (m) => set(K.mode, m);

export class ApiError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

export async function call(method, path, body) {
  let res;
  try {
    res = await fetch(API_URL + path, {
      method,
      headers: { ...(session() ? { authorization: `Bearer ${session()}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && session()) set(K.session, null);
    throw new ApiError(res.status, json.error || `Request failed (${res.status})`, json.details);
  }
  return json;
}

/** An org-scoped call: path is relative to /orgs/<current org>. */
export const org = (method, path, body) => call(method, `/orgs/${orgId()}${path}`, body);

export async function signIn(email, password) {
  const { session: s } = await call("POST", "/auth/sign-in", { email, password });
  set(K.session, s); setMode("cloud");
}
/** "signed-in", or "verify" when the server has emailed a code to confirm the address first. */
export async function signUp(name, email, password) {
  const r = await call("POST", "/auth/sign-up", { name, email, password });
  if (r.verify) return "verify";
  set(K.session, r.session); setMode("cloud"); return "signed-in";
}
/** "signed-in", or "verified" when the server wants them to sign in again afterwards. */
export async function verifyEmail(email, code) {
  const r = await call("POST", "/auth/verify-email", { email, code });
  if (!r.session) return "verified";
  set(K.session, r.session); setMode("cloud"); return "signed-in";
}
export const resendCode = (email) => call("POST", "/auth/resend-code", { email });
export async function signOut() {
  try { await call("POST", "/auth/sign-out"); } catch {}
  set(K.session, null); set(K.org, null); setMode(null);
}
