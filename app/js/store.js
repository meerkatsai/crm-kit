// State, event log and the deal state machine (the "event layer").
// Every write goes through `commit`, which appends an event shaped like a Meerkats contact event.
import { seed as baseSeed, dateOnly, at } from "./seed.js";
import * as C from "./catalog.js";

const KEY = "fieldcrm.v1";
let S = load();
const subs = new Set();

// Signed-in mode. R is the server: every write to a core record (account, site, contact, deal,
// stakeholder, note, task, visit, quote) is applied here first, then sent to the API. When the API
// refuses, the app reloads the org from the server, so the screen never shows what wasn't saved.
let R = null, cloudKey = null;
export const isCloud = () => !!R;
/** Switch to an organization loaded from the server. `key` keeps this browser's local-only extras. */
export function enterCloud(state, remote, key) { S = state; R = remote; cloudKey = key; notify(); }
/** Replace the server-owned data after a resync, keeping what the user is looking at. */
export function replaceState(state) { S = state; notify(); }

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const s = JSON.parse(raw); if (s && (s.version === 1 || s.version === 2)) return ensureAdmin(s); }
  } catch {}
  return seed();
}
function seed() { return ensureAdmin(baseSeed()); }

/** v2 state: everything the settings, contacts and access-control screens need. Idempotent, so it also upgrades v1 saves. */
export function ensureAdmin(s) {
  const D = (k, v) => { if (s[k] === undefined) s[k] = v; };
  if (!s.cloud && !s.users.some((u) => u.id === "u_neha")) s.users.push({ id: "u_neha", name: "Neha Kapoor", role: "admin", region: "All regions", initials: "NK" });
  const PROF = { u_priya: ["Field Sales Engineer", "+91 98450 20001"], u_aarav: ["Field Sales Engineer", "+91 98220 20002"], u_karthik: ["Field Sales Engineer", "+91 94440 20003"],
    u_rohan: ["Regional Sales Manager", "+91 98450 20004"], u_neha: ["Head of Sales Operations", "+91 98450 20005"] };
  for (const u of s.users) {
    const [title, phone] = PROF[u.id] || ["Sales", ""];
    u.roleKey ??= u.role === "manager" ? "manager" : u.role === "admin" ? "owner" : "rep";
    u.title ??= title; u.phone ??= phone; u.email ??= u.name.toLowerCase().replace(/\s+/g, ".") + "@northstar.example";
    u.timezone ??= "Asia/Kolkata"; u.callLanguage ??= "English"; u.pronunciation ??= ""; u.status ??= "active";
    if (!s.cloud) u.managerId ??= u.role === "rep" ? "u_rohan" : u.id === "u_rohan" ? "u_neha" : null;
    u.signature ??= `${u.name}\n${u.title}\n${s.org?.name || "Northstar Automation"}`;
  }
  const touch = {};
  for (const d of s.deals) for (const k of d.stakeholders) if (k.lastTouch && (!touch[k.contactId] || k.lastTouch > touch[k.contactId])) touch[k.contactId] = k.lastTouch;
  for (const c of s.contacts) {
    const a = s.accounts.find((x) => x.id === c.accountId);
    c.ownerId ??= a?.ownerId || s.me; c.department ??= ""; c.whatsapp ??= c.phone; c.linkedin ??= ""; c.preferred ??= "phone";
    c.seniority ??= /CFO|Director|Owner|Head of/i.test(c.title) ? "senior" : /Head|Manager/i.test(c.title) ? "manager" : "individual";
    c.dnc ??= false; c.consent ??= { email: "granted", whatsapp: "unknown" }; c.lastContactedAt ??= touch[c.id] || null;
    c.createdAt ??= at(-60); c.custom ??= {}; c.archived ??= false;
  }
  for (const a of s.accounts) { a.custom ??= {}; a.domain ??= ""; a.assets ??= []; }
  for (const p of s.products) p.archived ??= false;
  D("org", { name: "Northstar Automation", industry: "Industrial automation", currency: "INR", timezone: "Asia/Kolkata", notetaker: "Tayra Notetaker",
    domains: ["northstar.example"], sharedInboxes: ["sales@northstar.example"], priceReasonRequired: true, dealMap: true, geofenceM: 300,
    visitEvery: { A: 14, B: 30, C: 60 }, meetings: { video: false, autoJoin: true, internal: false, internalActions: false } });
  D("roles", C.DEFAULT_ROLES.map((r) => ({ ...r, perms: [...r.perms] })));
  D("policies", { ...C.DEFAULT_POLICIES });
  D("invites", []);
  D("notifOrg", JSON.parse(JSON.stringify(C.DEFAULT_ORG_NOTIF)));
  D("notifUser", {}); D("smsOptIn", {}); D("briefTime", { org: "09:00" });
  D("sharedChannels", { deal_health_alert: { slack: "#deal-alerts" }, approval_request: { slack: "#sales-approvals" } });
  D("prefs", {});
  D("aiContext", { u_priya: { roleTitle: "Field Sales Engineer", fn: "Field sales", responsibilities: ["Plant visits", "Technical demos", "Quotes and follow-up"],
    priorities: ["Close Kaveri palletizing this quarter", "Grow food and beverage accounts"], tools: ["WhatsApp", "Tally", "Excel"], territory: "Bengaluru and Mysuru",
    city: "Bengaluru", region: "Karnataka", country: "India", competitors: ["Ace Systems", "Siemens partners"], keywords: ["palletizing", "end-of-line", "packaging automation"],
    excludedCompanies: [], excludedIndustries: ["Defence"], signals: ["capex", "expansion", "tender", "leadership_change"],
    learned: [{ id: "l1", text: "Wants the morning brief at 8:30, before the first drive", from: "Call with Tayra", at: at(-3) },
      { id: "l2", text: "Keeps Friday afternoons free for the weekly review", from: "Call with Tayra", at: at(-10) }] } });
  D("orgContext", { offering: "Factory automation for Indian manufacturers: PLCs, drives, conveyors, palletizing cells, vision QC and retrofit services.",
    icp: "Mid-size plants (200 to 2,000 staff) in food and beverage, automotive components, pharma packaging and plastics, upgrading legacy lines.",
    segments: ["Food & beverage", "Automotive", "Pharma packaging", "Plastics"], geography: ["Karnataka", "Maharashtra", "Tamil Nadu"],
    competitors: ["Ace Systems (Rockwell partner)", "Siemens partners", "Local integrators"], internal: "Never quote retrofit below 18% margin." });
  D("briefRules", { enabled: false, classes: ["customer", "prospect"], minValue: 0, sections: ["attendees", "deal_status", "open_risks", "last_touch", "promises", "ask"] });
  D("sectors", [...new Set(s.accounts.map((a) => a.industry))]);
  D("classifications", [...C.CLASSIFICATIONS]);
  D("customFields", [
    { id: "cf1", object: "account", key: "plant_count", label: "Plants / sites", type: "number", options: [], required: false },
    { id: "cf2", object: "contact", key: "language", label: "Preferred language", type: "select", options: ["English", "Hindi", "Kannada", "Marathi", "Tamil"], required: false },
    { id: "cf3", object: "deal", key: "funding", label: "Funding route", type: "select", options: ["Capex", "Opex", "Subsidy"], required: false }]);
  D("connections", {});
  D("integrations", { meerkats: { status: "connected", at: at(-30), by: "u_neha" } });
  D("tokens", []); D("imports", []); D("audit", []); D("exports", []);
  D("automations", { quiet_task: { on: true, days: 14 }, gate_tasks: { on: true }, discount_guard: { on: true }, stale_quote: { on: true, days: 5 } });
  D("billing", { plan: "Pilot", trialEnds: dateOnly(14) });
  s.settings.gatesOff ??= {};
  s.version = 2;
  return s;
}
// Signed in, only what the server doesn't hold is kept in this browser; records are reloaded from the server.
function save() { try { localStorage.setItem(R ? cloudKey : KEY, JSON.stringify(R ? R.localPart(S) : S)); } catch {} }
export const state = () => S;
export const subscribe = (fn) => (subs.add(fn), () => subs.delete(fn));
const notify = () => { save(); subs.forEach((f) => f()); };
export function resetDemo() { S = seed(); notify(); }

/** New ids: UUIDs when signed in (the server accepts ids chosen by the client), short ids in the demo. */
export const uid = (p) => (R ? crypto.randomUUID() : p + Math.random().toString(36).slice(2, 9));
export const nowIso = () => new Date().toISOString();
export const today = () => dateOnly(0);

// ---------- lookups ----------
export const me = () => S.users.find((u) => u.id === S.me);
/** A user, or a placeholder for one this person can't list (the server only shares the people it allows). */
export const user = (id) => S.users.find((u) => u.id === id) || (id ? { id, name: "Teammate", initials: "T", roleKey: "rep", role: "rep", status: "inactive", title: "" } : undefined);
export const account = (id) => S.accounts.find((a) => a.id === id);
export const contact = (id) => S.contacts.find((c) => c.id === id);
export const deal = (id) => S.deals.find((d) => d.id === id);
export const site = (accountId, siteId) => account(accountId)?.sites.find((s) => s.id === siteId);

// ---------- access control (roles + org policy ceilings, same rule as permission_effect() in SQL) ----------
/** The app's permission names that the database spells differently. */
const SERVER_PERM = { "accounts.edit": "companies.edit" };
export function can(perm, uid = S.me) {
  if (R && uid === S.me && S.perms) return S.perms[SERVER_PERM[perm] || perm] || "deny"; // the server's answer for the signed-in person
  const u = user(uid); if (!u || u.status !== "active") return "deny";
  const r = S.roles.find((x) => x.key === u.roleKey);
  if (!r || !r.perms.includes(perm)) return "deny";
  return S.policies[perm] || "allow";
}
export const allowed = (perm) => can(perm) === "allow";
export const role = (key) => S.roles.find((r) => r.key === key);
export function reportsOf(uid) { const out = []; const walk = (id) => S.users.filter((u) => u.managerId === id).forEach((u) => { out.push(u.id); walk(u.id); }); walk(uid); return out; }
/** Rows the current user may see: own, plus their team's (data.team), or all (data.view_all). */
export function scope(rows, key = "ownerId") {
  if (allowed("data.view_all")) return rows;
  const team = allowed("data.team") ? reportsOf(S.me) : [];
  return rows.filter((r) => r[key] === S.me || team.includes(r[key]));
}
export const isManager = () => allowed("data.view_all") || allowed("data.team");

export const dealValue = (d) => d.lines.reduce((s, l) => s + l.qty * l.price * (1 - (l.discount || 0) / 100), 0);
export const quoteValue = (d, q) => d.lines.reduce((s, l) => s + l.qty * l.price, 0) * (1 - (q?.discount || 0) / 100);

// ---------- stages + gates (state machine) ----------
const has = (d, role) => d.stakeholders.some((s) => s.role === role);
const met = (d, role) => d.stakeholders.some((s) => s.role === role && s.met);
const visitDone = (d) => S.visits.some((v) => v.dealId === d.id && v.status === "done");
const req = (ok, label, fix) => ({ ok: !!ok, label, fix });

export const STAGES = [
  { id: "discovery", name: "Discovery", prob: 10, kind: "open", gate: () => [] },
  { id: "survey", name: "Site survey", prob: 20, kind: "open",
    gate: (d) => [req(d.stakeholders.length > 0, "At least one stakeholder linked", "Add a stakeholder")] },
  { id: "spec", name: "Solution & spec", prob: 35, kind: "open",
    gate: (d) => [req(visitDone(d), "Site visit completed", "Schedule and complete a site visit"),
      req(has(d, "technical_evaluator"), "Technical evaluator identified", "Identify the technical evaluator")] },
  { id: "trial", name: "Trial / sample", prob: 50, kind: "open",
    gate: (d) => [req(d.specs.length > 0, "Requirements captured in the spec registry", "Capture specs from the customer"),
      req(d.trials.length > 0, "Trial plan with success criteria", "Agree a trial plan and success criteria")] },
  { id: "proposal", name: "Proposal & quote", prob: 65, kind: "open",
    gate: (d) => [req(d.trials.length === 0 || d.trials.some((t) => t.status === "passed"), "Trial passed (or no trial needed)", "Close out the trial"),
      req(has(d, "economic_buyer"), "Economic buyer identified", "Identify who signs the budget")] },
  { id: "negotiation", name: "Negotiation", prob: 80, kind: "open",
    gate: (d) => [req(d.quotes.some((q) => q.status === "sent" || q.status === "accepted"), "Quote sent to the customer", "Send an approved quote"),
      req(met(d, "economic_buyer"), "Economic buyer met in person", "Meet the economic buyer"),
      req(d.plan.length > 0, "Mutual action plan agreed", "Agree a mutual action plan")] },
  { id: "won", name: "Won", prob: 100, kind: "won",
    gate: (d) => [req(d.order?.po, "Purchase order received", "Record the PO number")] },
  { id: "lost", name: "Lost", prob: 0, kind: "lost", gate: () => [] },
];
export const stage = (id) => STAGES.find((s) => s.id === id) || { id, name: "Unknown stage", prob: 0, kind: "open", gate: () => [] };
/** Gates as the database checks them (pipeline_stages.gate), so the app warns before the server refuses. */
function serverGate(g = {}) {
  return (d) => [
    ...(g.required_fields || []).map((f) => f === "amount" ? req(dealValue(d) > 0, "Deal value entered", "Add the deal value")
      : f === "close_date" ? req(d.closeDate, "Close date set", "Set the expected close date") : req((d.custom || {})[f], `${f} filled in`, `Fill in ${f}`)),
    ...(g.required_contact_roles || []).map((r) => req(has(d, r), `${ROLE_LABEL[r] || r} identified`, `Add the ${(ROLE_LABEL[r] || r).toLowerCase()} to the buying committee`)),
    ...(g.require_next_step ? [req((d.nextStep || "").trim(), "Next step written down", "Write the next step on the deal")] : []),
    ...(g.require_approved_quote ? [req(d.quotes.some((q) => ["approved", "sent", "accepted"].includes(q.status)), "Quote sent to the customer", "Send a quote")] : []),
  ];
}
/** Replace the demo stages with the org's pipeline. Each: {id, serverId, name, prob, kind, gate (json)}. */
export function useStages(list) { STAGES.splice(0, STAGES.length, ...list.map((x) => ({ ...x, gate: serverGate(x.gate) }))); }
export const gateOff = (stageId, label) => (S.settings.gatesOff?.[stageId] || []).includes(label);
export const stageIndex = (id) => STAGES.findIndex((s) => s.id === id);
export const openStages = () => STAGES.filter((s) => s.kind === "open");
export const ROLE_LABEL = { champion: "Champion", economic_buyer: "Economic buyer", decision_maker: "Decision maker",
  technical_evaluator: "Technical evaluator", procurement: "Procurement", influencer: "Influencer", end_user: "End user", blocker: "Blocker" };
// Roles a deal should cover by the time it reaches each stage.
export const REQUIRED_ROLES = { discovery: ["champion"], survey: ["champion"], spec: ["champion", "technical_evaluator"],
  trial: ["champion", "technical_evaluator"], proposal: ["champion", "technical_evaluator", "economic_buyer"],
  negotiation: ["champion", "technical_evaluator", "economic_buyer", "procurement"], won: [], lost: [] };

/** Requirements to enter `to`: every gate between the current stage and the target must hold. */
export function gateCheck(d, to) {
  const target = stage(to);
  if (!target || target.kind === "lost") return [];
  const from = stageIndex(d.stage), ti = stageIndex(to);
  if (ti <= from) return [];
  const out = [];
  for (let i = from + 1; i <= ti; i++) for (const r of STAGES[i].gate(d)) if (!r.ok && !gateOff(STAGES[i].id, r.label)) out.push({ ...r, stage: STAGES[i].name });
  return out;
}

// ---------- health ----------
const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : 999);
export const lastActivity = (d) => S.events.filter((e) => e.entityId === d.id).reduce((m, e) => (e.occurred_at > m ? e.occurred_at : m), d.stageEnteredAt);
export function health(d) {
  if (d.stage === "won") return { score: 100, label: "Won", tone: "success", reasons: [] };
  if (d.stage === "lost") return { score: 0, label: "Lost", tone: "neutral", reasons: [] };
  let score = 80; const reasons = [];
  const quiet = daysSince(lastActivity(d));
  if (quiet >= 14) { score -= 25; reasons.push(`No activity for ${quiet} days`); } else if (quiet >= 7) { score -= 10; reasons.push(`Quiet for ${quiet} days`); }
  const need = REQUIRED_ROLES[d.stage] || [];
  const missing = need.filter((r) => !has(d, r));
  if (missing.length) { score -= 12 * missing.length; reasons.push(`Missing ${missing.map((r) => ROLE_LABEL[r].toLowerCase()).join(", ")}`); }
  if (has(d, "economic_buyer") && !met(d, "economic_buyer") && stageIndex(d.stage) >= stageIndex("proposal")) { score -= 12; reasons.push("Economic buyer not met yet"); }
  if (d.stakeholders.length === 1) { score -= 10; reasons.push("Single-threaded: one contact"); }
  const overdue = S.tasks.filter((t) => t.dealId === d.id && t.status === "open" && t.due < today()).length;
  if (overdue) { score -= 8 * overdue; reasons.push(`${overdue} overdue task${overdue > 1 ? "s" : ""}`); }
  const slipped = d.plan.filter((m) => !m.done && m.due < today()).length;
  if (slipped) { score -= 10; reasons.push(`${slipped} plan milestone${slipped > 1 ? "s" : ""} slipped`); }
  const openCommit = d.commitments.filter((k) => !k.done && k.due < today()).length;
  if (openCommit) { score -= 8; reasons.push("A promise to the customer is overdue"); }
  const q = d.quotes.find((q) => q.status === "sent");
  if (q && daysSince(q.expiresAt) > -5 && q.expiresAt >= today()) { score -= 5; reasons.push("Quote expires within 5 days"); }
  if (d.closeDate < today()) { score -= 15; reasons.push("Close date has passed"); }
  score = Math.max(5, Math.min(100, score));
  const label = score >= 70 ? "On track" : score >= 45 ? "Watch" : "At risk";
  const tone = score >= 70 ? "success" : score >= 45 ? "pending" : "danger";
  return { score, label, tone, reasons };
}

// ---------- event log ----------
export function log(entityId, event_type, event_category, summary, { source = "rep", metadata = {} } = {}) {
  S.events.unshift({ id: uid("e"), entity: entityId.startsWith("d_") ? "deal" : entityId.startsWith("a_") ? "account" : S.contacts.some((c) => c.id === entityId) ? "contact" : "other",
    entityId, event_type, event_category, source, occurred_at: nowIso(), summary, actorId: source === "agent" || source === "automation" ? null : S.me, metadata });
}

// ---------- actions ----------
export function setMe(id) { if (R) return; S.me = id; notify(); }

export function moveStage(dealId, to, { source = "rep", force = false } = {}) {
  const d = deal(dealId); if (!d || d.stage === to) return { ok: true };
  const missing = S.settings.agents.guard === "off" ? [] : gateCheck(d, to);
  if (missing.length && !force) {
    log(d.id, "deal.stage_blocked", "pipeline", `Move to ${stage(to).name} blocked: ${missing.map((m) => m.label).join("; ")}`, { source: "automation", metadata: { to, missing: missing.map((m) => m.label) } });
    notify();
    return { ok: false, missing };
  }
  const from = d.stage, fromAt = d.stageEnteredAt;
  d.stage = to; d.stageEnteredAt = nowIso();
  log(d.id, "deal.stage_changed", "pipeline", `Stage: ${stage(from).name} → ${stage(to).name}`, { source, metadata: { from, to } });
  notify();
  R?.moveStage(d, to, () => { d.stage = from; d.stageEnteredAt = fromAt; notify(); });
  return { ok: true };
}

export function createFixTasks(dealId, missing) {
  for (const m of missing) { const t = { id: uid("t"), title: m.fix, dealId, ownerId: deal(dealId).ownerId, due: dateOnly(2), priority: "high", source: "automation", status: "open" }; S.tasks.unshift(t); R?.createTask(t); }
  log(dealId, "task.created", "work", `${missing.length} task${missing.length > 1 ? "s" : ""} created from stage gate`, { source: "automation" });
  notify();
}

export function addNote(dealId, text, source = "rep") {
  const d = deal(dealId);
  const n = { id: uid("n"), text, source: source === "voice" ? "Voice note" : "Note by " + me().name };
  d.memory.unshift(n); R?.addNote(dealId, n);
  log(dealId, "note.added", "engagement", text.length > 120 ? text.slice(0, 117) + "…" : text, { source });
  notify();
}

export function addTask({ title, dealId = null, due = today(), priority = "medium", source = "rep", ownerId = S.me, needsReview = false }) {
  const t = { id: uid("t"), title, dealId, ownerId, due, priority, source, status: "open", needsReview };
  S.tasks.unshift(t); R?.createTask(t);
  if (dealId) log(dealId, "task.created", "work", `Task: ${title}`, { source });
  notify(); return t;
}
export function toggleTask(id) {
  const t = S.tasks.find((x) => x.id === id); if (!t) return;
  t.status = t.status === "done" ? "open" : "done"; t.needsReview = false; R?.updateTask(t);
  if (t.dealId) log(t.dealId, t.status === "done" ? "task.completed" : "task.reopened", "work", `${t.status === "done" ? "Done" : "Reopened"}: ${t.title}`);
  notify();
}
export function acceptTask(id) { const t = S.tasks.find((x) => x.id === id); if (t) { t.needsReview = false; notify(); } }

export function checkIn(visitId) {
  const v = S.visits.find((x) => x.id === visitId); if (!v) return;
  v.status = "checked_in"; v.checkInAt = nowIso(); R?.updateVisit(v);
  log(v.dealId || v.accountId, "visit.checked_in", "field", `Checked in at ${site(v.accountId, v.siteId)?.name || account(v.accountId).name}`);
  notify();
}
export function checkOut(visitId, notes) {
  const v = S.visits.find((x) => x.id === visitId); if (!v) return;
  v.status = "done"; v.checkOutAt = nowIso(); v.notes = notes || v.notes || ""; R?.updateVisit(v);
  const mins = v.checkInAt ? Math.max(1, Math.round((Date.parse(v.checkOutAt) - Date.parse(v.checkInAt)) / 6e4)) : null;
  log(v.dealId || v.accountId, "visit.checked_out", "field", `Visit at ${site(v.accountId, v.siteId)?.name}${mins ? `, ${mins} min` : ""}`);
  notify();
}
export function planVisit({ accountId, dealId, start, purpose }) {
  const a = account(accountId);
  const v = { id: uid("v"), accountId, siteId: a.sites[0]?.id || null, dealId, ownerId: S.me, start, purpose, status: "planned" };
  S.visits.push(v); R?.createVisit(v);
  log(dealId || accountId, "visit.planned", "field", `Visit planned: ${purpose}`); notify();
}

export function stage_approval(a) {
  const item = { id: uid("ap"), status: "pending", createdAt: nowIso(), queue: "mine", confidence: 0.8, ...a };
  S.approvals.unshift(item);
  if (item.dealId) log(item.dealId, "approval.staged", "agent", `${item.agent} staged: ${item.title}`, { source: "agent" });
  notify(); return item;
}

/** Apply a staged action. `edited` replaces the payload (mirrors Meerkats inbox_approve {id, edited}). */
export function approve(id, edited) {
  const a = S.approvals.find((x) => x.id === id); if (!a || a.status !== "pending") return;
  const p = edited ? { ...a.payload, ...edited } : a.payload;
  const d = a.dealId ? deal(a.dealId) : null;
  if (a.type === "email") { log(a.dealId || p.contactId, "email.sent", "engagement", `Email sent to ${p.to}: "${p.subject}"`, { metadata: { subject: p.subject } }); const c = p.contactId ? contact(p.contactId) : S.contacts.find((x) => x.email === p.to); if (c) stampTouch(c, a.dealId); }
  if (a.type === "export") S.exports.unshift({ id: uid("x"), by: p.by, ids: p.ids, label: p.label, approvedAt: nowIso(), approvedBy: S.me });
  if (a.type === "quote_discount" && d) { const q = d.quotes.find((x) => x.id === p.quoteId); if (q) { q.discount = p.discount; q.status = "sent"; q.sentAt = nowIso(); R?.updateQuote(q); } log(d.id, "quote.sent", "commercial", `Quote v${q?.version} approved at ${p.discount}% and sent`); }
  if (a.type === "field_update" && d) { d[p.field] = p.to; R?.updateDeal(d); log(d.id, "deal.updated", "pipeline", `${p.field === "closeDate" ? "Close date" : p.field} → ${p.to}`, { metadata: p }); }
  if (a.type === "stakeholder" && d) { if (!d.stakeholders.some((s) => s.contactId === p.contactId)) { const k = { contactId: p.contactId, role: p.role, influence: "high", sentiment: "unknown", met: false, lastTouch: null }; d.stakeholders.push(k); R?.setStakeholder(d, k); } log(d.id, "stakeholder.added", "pipeline", `${contact(p.contactId)?.name} added as ${ROLE_LABEL[p.role]}`); }
  if (a.type === "stage_change" && d) { const r = moveStage(d.id, p.to, { source: "agent" }); if (!r.ok) { a.blocked = r.missing.map((m) => m.label); notify(); return r; } }
  if (a.type === "tasks") for (const t of p.tasks) { const x = { id: uid("t"), title: t.title, dealId: a.dealId, ownerId: S.me, due: t.due, priority: t.priority || "medium", source: "agent", status: "open" }; S.tasks.unshift(x); R?.createTask(x); }
  if (a.type === "commitments" && d) for (const c of p.items) d.commitments.unshift({ id: uid("k"), text: c.text, due: c.due, done: false, by: c.by || "us" });
  a.status = "approved"; a.decidedAt = nowIso(); a.decidedBy = S.me;
  if (a.dealId) log(a.dealId, "approval.approved", "agent", `Approved: ${a.title}`);
  notify(); return { ok: true };
}
export function reject(id, reason = "") {
  const a = S.approvals.find((x) => x.id === id); if (!a) return;
  a.status = "rejected"; a.decidedAt = nowIso(); a.reason2 = reason;
  if (a.dealId) log(a.dealId, "approval.rejected", "agent", `Rejected: ${a.title}${reason ? ` (${reason})` : ""}`);
  notify();
}

export function updateDeal(id, patch, summary) { Object.assign(deal(id), patch); log(id, "deal.updated", "pipeline", summary); notify(); R?.updateDeal(deal(id)); }
export function toggleMilestone(dealId, mid) { const m = deal(dealId).plan.find((x) => x.id === mid); m.done = !m.done; log(dealId, "plan.milestone", "pipeline", `${m.done ? "Done" : "Reopened"}: ${m.title}`); notify(); }
export function addMilestone(dealId, title, due, owner) { deal(dealId).plan.push({ id: uid("m"), title, due, owner, done: false }); log(dealId, "plan.milestone_added", "pipeline", `Plan: ${title} by ${due}`); notify(); }
export function toggleCommitment(dealId, kid) { const k = deal(dealId).commitments.find((x) => x.id === kid); k.done = !k.done; log(dealId, "commitment.updated", "engagement", `${k.done ? "Kept" : "Reopened"}: ${k.text}`); notify(); }
export function addSpec(dealId, param, value, by) { deal(dealId).specs.push({ param, value, by, at: nowIso() }); log(dealId, "spec.captured", "pipeline", `Spec: ${param} = ${value}`); notify(); }
export function addTrial(dealId, item, criteria) { deal(dealId).trials.push({ item, criteria, status: "planned", result: "", at: nowIso() }); log(dealId, "trial.planned", "delivery", `Trial planned: ${item}`); notify(); }
export function setTrial(dealId, idx, status, result = "") { const t = deal(dealId).trials[idx]; t.status = status; t.result = result || t.result; log(dealId, "trial.updated", "delivery", `Trial ${status}: ${t.item}${result ? ` (${result})` : ""}`); notify(); }
export function setStakeholder(dealId, contactId, patch) {
  const d = deal(dealId); let s = d.stakeholders.find((x) => x.contactId === contactId);
  if (!s) { s = { contactId, role: "influencer", influence: "medium", sentiment: "unknown", met: false, lastTouch: null }; d.stakeholders.push(s); }
  Object.assign(s, patch); R?.setStakeholder(d, s);
  log(dealId, "stakeholder.updated", "pipeline", `${contact(contactId).name}: ${Object.entries(patch).map(([k, v]) => `${k} ${k === "role" ? ROLE_LABEL[v] : v}`).join(", ")}`);
  notify();
}
export function addContact(accountId, name, title) { return createContact({ accountId, name, title }); }
// The server keeps the deal's value (deals.amount); line items stay in this browser.
export function setLine(dealId, idx, patch) { Object.assign(deal(dealId).lines[idx], patch); notify(); R?.updateDeal(deal(dealId)); }
export function addLine(dealId, sku) { const p = S.products.find((x) => x.sku === sku); deal(dealId).lines.push({ sku, name: p.name, qty: 1, price: p.price, discount: 0 }); notify(); R?.updateDeal(deal(dealId)); }
/** A line with no catalog product: a name and a price, for orgs without a product list. */
export function addValueLine(dealId, name, price) { deal(dealId).lines.push({ sku: "", name: name || "Deal value", qty: 1, price: +price || 0, discount: 0 }); notify(); R?.updateDeal(deal(dealId)); }
export function removeLine(dealId, idx) { deal(dealId).lines.splice(idx, 1); notify(); R?.updateDeal(deal(dealId)); }

/** Quote: within the rep's discount limit it is sent; above it, the deal guard stages a manager approval. */
export function createQuote(dealId, discount, reason = "") {
  const d = deal(dealId);
  const q = { id: uid("q"), version: (d.quotes.at(-1)?.version || 0) + 1, discount, reason, status: "draft", sentAt: null, expiresAt: dateOnly(30) };
  d.quotes.push(q);
  const sendQuote = () => R?.createQuote(d, q);
  if (discount > S.settings.repDiscountLimit && can("quotes.discount") !== "allow") {
    q.status = "pending_approval"; sendQuote();
    log(d.id, "quote.created", "commercial", `Quote v${q.version} at ${discount}%: waiting for manager approval`);
    stage_approval({ type: "quote_discount", dealId, queue: "org", agent: "Deal guard", confidence: 1, title: `${discount}% discount on ${d.name} quote v${q.version}`,
      reason: `Above the ${S.settings.repDiscountLimit}% rep limit; needs manager approval${reason ? `. Rep's reason: ${reason}` : ""}`, payload: { quoteId: q.id, discount } });
  } else {
    q.status = "sent"; q.sentAt = nowIso(); sendQuote();
    log(d.id, "quote.sent", "commercial", `Quote v${q.version} sent at ${discount}% discount`);
    notify();
  }
  return q;
}
export function recordPO(dealId, po) { const d = deal(dealId); d.order = { po, status: "Order booked", at: nowIso() }; log(dealId, "order.received", "commercial", `PO ${po} received`); return moveStage(dealId, "won"); }
export function setAiRead(dealId, read) { deal(dealId).aiRead = { ...read, at: nowIso() }; notify(); }
export function replaceLastChat(m) { S.chat[S.chat.length - 1] = m; save(); }
export function addDeal(d) { S.deals.push(d); log(d.id, "deal.created", "pipeline", `Deal created: ${d.name}`); notify(); R?.createDeal(d); }
export function pushChat(m) { S.chat.push(m); if (S.chat.length > 40) S.chat.splice(0, S.chat.length - 40); save(); }
export function clearChat() { S.chat = []; notify(); }
export function setSetting(k, v) { S.settings[k] = v; notify(); }
export function setAgent(k, v) { S.settings.agents[k] = v; notify(); }

// Compact context used by AI features. Names only, no internal ids leak into prompts beyond deal ids.
export function dealContext(d) {
  const a = account(d.accountId); const h = health(d);
  return {
    id: d.id, name: d.name, account: a.name, industry: a.industry, site: site(d.accountId, d.siteId)?.name, stage: stage(d.stage).name,
    days_in_stage: daysSince(d.stageEnteredAt), value_inr: Math.round(dealValue(d)), close_date: d.closeDate, competitor: d.competitor,
    health: h.score, health_reasons: h.reasons,
    stakeholders: d.stakeholders.map((s) => ({ name: contact(s.contactId)?.name, title: contact(s.contactId)?.title, role: ROLE_LABEL[s.role], met: s.met, sentiment: s.sentiment })),
    specs: d.specs.map((s) => `${s.param}: ${s.value}`), trials: d.trials.map((t) => `${t.item} [${t.status}] ${t.result || t.criteria}`),
    plan: d.plan.map((m) => `${m.title} (${m.owner}) due ${m.due}${m.done ? " done" : ""}`),
    quotes: d.quotes.map((q) => `v${q.version} ${q.discount}% ${q.status}`), commitments: d.commitments.filter((k) => !k.done).map((k) => `${k.text} due ${k.due}`),
    memory: d.memory.map((m) => m.text),
    open_tasks: S.tasks.filter((t) => t.dealId === d.id && t.status === "open").map((t) => `${t.title} due ${t.due}`),
    recent_events: S.events.filter((e) => e.entityId === d.id).slice(0, 8).map((e) => `${e.occurred_at.slice(0, 10)} ${e.summary}`),
    next_gate: (() => { const nxt = STAGES[stageIndex(d.stage) + 1]; return nxt && nxt.kind === "open" ? { stage: nxt.name, missing: gateCheck(d, nxt.id).map((m) => m.label) } : null; })(),
  };
}


// ---------- settings writes: one path, always audited ----------
export function audit(action, detail) { S.audit.unshift({ id: uid("au"), at: nowIso(), actorId: S.me, action, detail }); if (S.audit.length > 300) S.audit.length = 300; }
/** Apply a settings change, record it in the audit log and re-render. */
export function mutate(fn, action, detail) { fn(S); if (action) audit(action, detail || ""); notify(); }

// ---------- contacts ----------
export function createContact(f) {
  const a = account(f.accountId);
  const c = { id: uid("c"), accountId: f.accountId, name: f.name.trim(), title: f.title || "", department: f.department || "", email: f.email || "", phone: f.phone || "",
    whatsapp: f.whatsapp || f.phone || "", linkedin: f.linkedin || "", preferred: f.preferred || "phone", seniority: f.seniority || "individual",
    ownerId: f.ownerId || a?.ownerId || S.me, dnc: false, consent: { email: f.email ? "granted" : "unknown", whatsapp: "unknown" }, lastContactedAt: null,
    createdAt: nowIso(), custom: f.custom || {}, archived: false };
  S.contacts.push(c); R?.createContact(c);
  log(f.accountId, "contact.created", "engagement", `Contact added: ${c.name}${c.title ? `, ${c.title}` : ""}`, { source: f.source || "rep" });
  notify(); return c;
}
export function updateContact(id, patch, summary) {
  const c = contact(id); Object.assign(c, patch); R?.updateContact(c);
  log(id, "contact.updated", "engagement", summary || `Updated ${c.name}`);
  notify(); return c;
}
function stampTouch(c, dealId) {
  c.lastContactedAt = nowIso();
  for (const d of S.deals) for (const k of d.stakeholders) if (k.contactId === c.id && (!dealId || d.id === dealId)) k.lastTouch = c.lastContactedAt;
}
/** Log a call, WhatsApp, meeting or email with a contact: stamps last-contacted and the deal's buying committee. */
export function touchContact(id, channel, summary, dealId = null) {
  const c = contact(id); stampTouch(c, dealId);
  const type = { call: "call.logged", whatsapp: "whatsapp.sent", meeting: "meeting.held", email: "email.sent" }[channel] || "touch.logged";
  log(dealId || id, type, "engagement", `${{ call: "Call", whatsapp: "WhatsApp", meeting: "Met", email: "Email" }[channel] || "Touch"} with ${c.name}${summary ? `: ${summary}` : ""}`, { metadata: { contactId: id, channel } });
  notify();
}
/** Export goes through the org policy: allow = download now, approve = staged for a manager, deny = blocked. */
export function requestExport(ids, label) {
  const eff = can("contacts.export");
  if (eff === "approve") {
    S.approvals.unshift({ id: uid("ap"), type: "export", queue: "org", agent: "Org policy", confidence: 1, createdAt: nowIso(), status: "pending",
      title: `Export ${ids.length} contacts (${label})`, reason: "Contact export needs approval under the org policy", payload: { ids, label, by: S.me } });
    audit("contacts.export_requested", `${ids.length} contacts (${label})`); notify();
  } else if (eff === "allow") { audit("contacts.exported", `${ids.length} contacts (${label})`); notify(); }
  return eff;
}

// ---------- accounts ----------
export function createAccount(f) {
  const a = { id: uid("a_"), name: f.name.trim(), industry: f.industry || "", tier: f.tier || "C", ownerId: f.ownerId || S.me, classification: f.classification || "prospect",
    domain: f.domain || "", custom: f.custom || {}, assets: [],
    sites: [{ id: uid("s_"), name: f.siteName || "Main site", city: f.city || "", lat: +f.lat || 12.97, lng: +f.lng || 77.59 }] };
  S.accounts.push(a); R?.createAccount(a);
  if (a.industry && !S.sectors.includes(a.industry)) S.sectors.push(a.industry);
  log(a.id, "account.created", "pipeline", `Account created: ${a.name}`); notify(); return a;
}
export function updateAccount(id, patch, summary) { Object.assign(account(id), patch); R?.updateAccount(account(id)); log(id, "account.updated", "pipeline", summary || "Account updated"); notify(); }
export function addSite(accountId, f) { const a = account(accountId); const x = { id: uid("s_"), name: f.name, city: f.city, lat: +f.lat || a.sites[0]?.lat || 12.97, lng: +f.lng || a.sites[0]?.lng || 77.59 }; a.sites.push(x); R?.addSite(a, x); log(accountId, "site.added", "field", `Site added: ${f.name}, ${f.city}`); notify(); }
export function addAsset(accountId, f) { const x = { model: f.model, installed: f.installed, condition: f.condition, plan: f.plan, competitor: !!f.competitor }; account(accountId).assets.push(x); R?.addAsset(account(accountId), x); log(accountId, "asset.added", "field", `Installed base: ${f.model}`); notify(); }

// ---------- automations (run once a day when the app opens) ----------
export function runAutomations() {
  if (R) return 0; // signed in: automations will run on the server, not once per browser
  const t = today(); if (S.autoRanOn === t) return 0;
  let n = 0; const A = S.automations;
  if (A.quiet_task?.on) for (const d of S.deals) {
    if (["won", "lost"].includes(d.stage)) continue;
    const quiet = daysSince(lastActivity(d));
    if (quiet >= A.quiet_task.days && !S.tasks.some((x) => x.dealId === d.id && x.status === "open" && x.source === "automation" && x.title.startsWith("Re-engage"))) {
      S.tasks.unshift({ id: uid("t"), title: `Re-engage: no activity for ${quiet} days`, dealId: d.id, ownerId: d.ownerId, due: t, priority: "high", source: "automation", status: "open" });
      log(d.id, "task.created", "work", `Automation: ${quiet} days quiet, re-engage task created`, { source: "automation" }); n++;
    }
  }
  if (A.stale_quote?.on) for (const d of S.deals) for (const q of d.quotes) {
    if (q.status !== "sent" || !q.expiresAt) continue;
    const left = Math.round((Date.parse(q.expiresAt) - Date.parse(t)) / 864e5);
    if (left >= 0 && left <= A.stale_quote.days && !S.tasks.some((x) => x.dealId === d.id && x.status === "open" && x.title.startsWith(`Quote v${q.version} expires`))) {
      S.tasks.unshift({ id: uid("t"), title: `Quote v${q.version} expires in ${left} days: confirm or extend`, dealId: d.id, ownerId: d.ownerId, due: t, priority: "medium", source: "automation", status: "open" });
      log(d.id, "task.created", "work", `Automation: quote v${q.version} expires in ${left} days`, { source: "automation" }); n++;
    }
  }
  S.autoRanOn = t; save(); return n;
}
