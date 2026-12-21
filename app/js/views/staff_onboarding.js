// Meerkats staff: every organization's onboarding calls with Tayra, to check how they go.
// Only staff see this page; the API answers 404 to everyone else.
import * as api from "../api.js";
import { ENGINE_LABELS, setupSummary } from "../onboarding.js";
import { esc, I, ago, statusChip } from "../ui.js";

const STATUS = {
  ready: ["Not called", "neutral"], calling: ["Calling", "info"], in_call: ["On the call", "info"],
  review: ["Waiting for review", "pending"], applied: ["Applied", "success"], no_answer: ["No answer", "danger"],
  failed: ["Failed", "danger"], skipped: ["Set up later", "neutral"],
};
const FILTERS = [["all", "All"], ["attention", "Needs a look"], ["live", "In progress"], ["review", "Waiting for review"], ["applied", "Applied"]];
const inFilter = (s, f) => f === "all" || (f === "attention" ? ["failed", "no_answer"].includes(s.status)
  : f === "live" ? ["calling", "in_call"].includes(s.status) : s.status === f);

const S = { status: "idle", error: "", list: [], filter: "all", search: "", open: null, detail: null, detailError: "" };
const rr = () => window.__rerender();
const agent = (e) => (e ? ENGINE_LABELS[e] || e : "Default agent");
const chip = (status) => { const [t, tone] = STATUS[status] || [status, "neutral"]; return statusChip(tone, t); };

function duration(a, b) {
  if (!a || !b) return "";
  const s = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
const when = (iso) => iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";

async function load() {
  S.status = "loading"; S.error = ""; rr();
  try { S.list = (await api.call("GET", "/staff/onboarding")).sessions; S.status = "ready"; }
  catch (e) { S.status = "error"; S.error = e.status === 404 ? "This page is for the Meerkats team." : e.message; }
  rr();
}
async function openCall(id) {
  S.open = id; S.detail = null; S.detailError = ""; rr();
  try { const r = await api.call("GET", `/staff/onboarding/${id}`); if (S.open === id) S.detail = r.session; }
  catch (e) { if (S.open === id) S.detailError = e.message; }
  rr();
}

export function render(id) {
  if (S.status === "idle") { load(); }
  if (id && S.open !== id) openCall(id);
  if (!id && S.open) { S.open = null; S.detail = null; }
  const head = `<div class="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h1 class="t-h3 flex items-center gap-2">${I("phone", "size-5 text-brand")}Onboarding calls</h1>
    <p class="t-help mt-1 text-body">Every organization's setup calls with Tayra: how each went, what she saved and what was said. Only the Meerkats team sees this page.</p></div>
    <button class="btn btn-secondary btn-sm" data-action="so-refresh" ${S.status === "loading" ? "disabled" : ""}>${I("refresh", "size-3.5")}Refresh</button></div>`;
  if (S.status !== "ready") return `${head}<div class="empty"><p class="text-body font-medium">${S.status === "error" ? "Couldn't load the calls" : "Loading calls…"}</p>${S.error ? `<p class="t-help max-w-md">${esc(S.error)}</p>` : ""}</div>`;
  return head + (id ? detail() : list());
}

function list() {
  const q = S.search.trim().toLowerCase();
  const rows = S.list.filter((s) => inFilter(s, S.filter) && (!q || [s.org_name, s.person, s.email, s.phone].some((v) => String(v || "").toLowerCase().includes(q))));
  const count = (f) => S.list.filter((s) => inFilter(s, f)).length;
  return `<div class="mb-4 flex flex-wrap items-center gap-2">
    <div class="segmented">${FILTERS.map(([k, l]) => `<button class="segment ${S.filter === k ? "segment-active" : ""}" data-action="so-filter" data-id="${k}">${l}${k === "all" ? "" : ` <span class="text-fg-subtle">${count(k)}</span>`}</button>`).join("")}</div>
    <input class="input h-8 w-64 text-ui" data-input="so-search" value="${esc(S.search)}" placeholder="Search company, person, email or phone" aria-label="Search calls"></div>
  <div class="table-wrap"><table class="table"><thead><tr><th>Started</th><th>Organization</th><th>Person</th><th>Status</th><th>Call</th><th>Saved</th></tr></thead><tbody>
  ${rows.map((s) => `<tr class="cursor-pointer hover:bg-surface-muted" data-action="so-open" data-id="${s.id}" tabindex="0" aria-label="Open the call with ${esc(s.person)}">
    <td class="text-fg-muted" title="${esc(when(s.created_at))}">${ago(s.created_at)}</td>
    <td class="font-medium">${esc(s.org_name)}</td>
    <td><p>${esc(s.person)}</p><p class="text-caption text-fg-subtle">${esc(s.email)} · ${esc(s.phone)}</p></td>
    <td>${chip(s.status)}${s.call_error ? `<p class="mt-1 max-w-56 truncate text-caption text-danger-ink" title="${esc(s.call_error)}">${esc(s.call_error)}</p>` : ""}</td>
    <td class="text-fg-muted"><p>${s.call_started_at ? `${duration(s.call_started_at, s.call_ended_at) || "on now"} · ${s.turns} turns` : s.call_attempts ? `${s.call_attempts} tries` : "—"}</p>${s.call_attempts ? `<p class="text-caption text-fg-subtle">${esc(agent(s.engine))}</p>` : ""}</td>
    <td class="text-fg-muted">${s.sections?.length ? `${s.sections.length} section${s.sections.length === 1 ? "" : "s"}` : "—"}</td></tr>`).join("")
    || `<tr><td colspan="6" class="text-center text-fg-subtle">${S.list.length ? "No calls match." : "No onboarding calls yet."}</td></tr>`}
  </tbody></table></div>`;
}

function detail() {
  const back = `<a class="link mb-3 inline-flex items-center gap-1 text-ui" href="#onboarding-calls">${I("chevron", "size-3.5 rotate-180")}All calls</a>`;
  if (S.detailError) return `${back}<div class="empty"><p class="text-body font-medium">Couldn't open this call</p><p class="t-help">${esc(S.detailError)}</p></div>`;
  const s = S.detail;
  if (!s) return `${back}<div class="empty"><p class="t-help">Loading the call…</p></div>`;
  const t0 = Date.parse(s.call_started_at || s.created_at);
  const at = (iso) => { if (!iso) return ""; const x = Math.max(0, Math.round((Date.parse(iso) - t0) / 1000)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, "0")}`; };
  const fact = (label, value) => `<div><p class="stat-label">${esc(label)}</p><p class="text-ui">${value || "—"}</p></div>`;
  const p = s.profile || {};
  const site = p.website?.url || (typeof p.website === "string" ? p.website : "");
  const caller = s.person && !s.person.includes("@") ? s.person.split(" ")[0] : "Caller";
  return `${back}
  <div class="card mb-3"><div class="flex flex-wrap items-start justify-between gap-3">
    <div><p class="text-subheading">${esc(s.org_name)}</p><p class="t-help mt-0.5">${esc(s.person)} · ${esc(s.email)} · ${esc(s.phone)}</p></div>${chip(s.status)}</div>
    <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      ${fact("Started", esc(when(s.created_at)))}${fact("Call length", esc(duration(s.call_started_at, s.call_ended_at)))}
      ${fact("Voice agent", esc(s.call_attempts ? agent(s.engine) : ""))}${fact("Applied", esc(s.applied_at ? when(s.applied_at) : ""))}</div>
    ${s.call_error ? `<p class="mt-3 rounded-btn bg-danger-tint p-2 text-ui text-danger-ink">${esc(s.call_error)}</p>` : ""}
    ${p.company || site ? `<p class="t-help mt-3">${p.company ? "From the start screen" : "Website found"}: ${esc([p.company, p.industry, p.role, p.teamSize && `team ${p.teamSize}`, p.city, site].filter(Boolean).join(" · "))}</p>` : ""}</div>
  <div class="grid gap-3 lg:grid-cols-2">
    <div class="card"><p class="text-ui font-medium">Transcript</p>
      <div class="mt-3 max-h-[36rem] space-y-2 overflow-y-auto text-ui">${(s.transcript || []).map((t) => `<p>${t.at ? `<span class="mr-1 font-mono text-caption text-fg-subtle">${at(t.at)}</span>` : ""}<span class="font-medium ${t.role === "tayra" ? "text-info-ink" : ""}">${t.role === "tayra" ? "Tayra" : esc(caller)}:</span> ${esc(t.text)}</p>`).join("")
        || `<p class="text-fg-subtle">${["calling", "in_call"].includes(s.status) ? "The transcript arrives when the call ends." : "No transcript: the call didn't happen or didn't finish."}</p>`}</div></div>
    <div class="card"><p class="text-ui font-medium">What Tayra saved</p><div class="mt-2 divide-y divide-line">${setupSummary(s)}</div>
      <details class="mt-3"><summary class="cursor-pointer text-caption text-fg-muted">Raw data</summary><pre class="mt-2 max-h-80 overflow-auto rounded-btn bg-surface-muted p-2 text-caption">${esc(JSON.stringify({ profile: s.profile, draft: s.draft }, null, 2))}</pre></details></div>
  </div>`;
}

export const actions = {
  "so-refresh": () => { load(); if (S.open) openCall(S.open); },
  "so-filter": (el) => { S.filter = el.dataset.id; return true; },
  "so-open": (el) => { location.hash = `onboarding-calls/${el.dataset.id}`; },
};
export const inputs = { "so-search": (v) => { S.search = v; } };
