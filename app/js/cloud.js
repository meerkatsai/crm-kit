// Signed-in mode: sign-in screens, loading an organization from crm-api into the app's state,
// and sending changes back. The server owns accounts, sites, contacts, deals, the buying committee,
// notes, tasks, visits, quotes and the activity timeline. Everything else the app shows (specs,
// trials, action plans, approvals, settings) is kept in this browser per org until the API covers it.
import * as api from "./api.js";
import * as st from "./store.js";
import { esc, toast } from "./ui.js";
import * as onboarding from "./onboarding.js";

let identity = null, orgs = [], current = null;
export const info = () => ({ identity, orgs, current });

// ---------- start ----------
/** Decide what to show. Returns "demo", "cloud", or "auth" (a sign-in screen is up and the app waits). */
export async function boot() {
  // An invitation link: keep its token through sign-in, then redeem it.
  const invite = new URLSearchParams(location.search).get("invite");
  if (invite) { sessionStorage.setItem("fieldcrm.invite", invite); history.replaceState(null, "", location.pathname + location.hash); api.setMode(null); }
  if (api.mode() === "demo") return "demo";
  if (!api.session()) { authScreen(); return "auth"; }
  try {
    const me = await api.call("GET", "/me");
    identity = { ...me.identity, calls: me.calls !== false }; orgs = me.organizations;
  } catch (e) {
    if (e.status === 401) { authScreen(); return "auth"; }
    fullPage(`<p class="text-body font-medium">Can't reach the server</p><p class="t-help mt-1">${esc(e.message)}</p>
      <div class="mt-4 flex gap-2"><button class="btn btn-primary" onclick="location.reload()">Try again</button><button class="btn btn-secondary" id="use-demo">Use the demo</button></div>`);
    document.getElementById("use-demo").onclick = useDemo;
    return "auth";
  }
  const pending = sessionStorage.getItem("fieldcrm.invite");
  if (pending) {
    sessionStorage.removeItem("fieldcrm.invite");
    try { const { organizationId } = await api.call("POST", "/invitations/accept", { token: pending }); api.setOrg(organizationId); location.reload(); return "auth"; }
    catch (e) { toast(`Couldn't accept the invitation: ${e.message}`, "danger"); }
  }
  if (!orgs.length) { onboarding.aboutYou(identity); return "auth"; }
  current = orgs.find((o) => o.id === api.orgId()) || orgs[0];
  api.setOrg(current.id);
  // A new org whose setup isn't finished goes back to where it left off (admins only; others just use the CRM).
  try {
    const head = await api.org("GET", "");
    const ob = head.organization.onboarding;
    if (ob && !["applied", "skipped"].includes(ob.status) && head.permissions["admin.org"]) {
      const { onboarding: s } = await api.org("GET", "/onboarding");
      if (onboarding.resume(s)) return "auth";
    }
  } catch {}
  fullPage(`<p class="t-help">Loading ${esc(current.name)}…</p>`, false);
  try { await enterOrg(); }
  catch (e) {
    fullPage(`<p class="text-body font-medium">Couldn't load ${esc(current.name)}</p><p class="t-help mt-1">${esc(e.message)}</p><button class="btn btn-primary mt-4" onclick="location.reload()">Try again</button>`);
    return "auth";
  }
  showShell(true);
  return "cloud";
}

function useDemo() { api.setMode("demo"); location.reload(); }
export function leaveDemo() { api.setMode(null); location.reload(); }
export async function signOut() { await api.signOut(); location.reload(); }
export function switchOrg(id) { api.setOrg(id); location.reload(); }

// ---------- screens ----------
function showShell(on) {
  document.getElementById("sidebar").style.display = on ? "" : "none";
  document.querySelector("header.topbar").style.display = on ? "" : "none";
}
function fullPage(inner, card = true) {
  showShell(false);
  document.getElementById("main").innerHTML = `<div class="mx-auto mt-[12vh] max-w-sm">
    <div class="mb-6 flex items-center gap-2"><span class="grid size-8 place-items-center rounded-btn bg-ink text-label font-semibold text-white">F</span><p class="text-subheading">Field CRM</p></div>
    ${card ? `<div class="card">${inner}</div>` : inner}</div>`;
}
const busy = (form, on) => form.querySelectorAll("button, input").forEach((x) => (x.disabled = on));
const errorLine = (form, msg) => { form.querySelector(".form-error").textContent = msg || ""; };

function authScreen(tab = "in", note = "", email = "") {
  const up = tab === "up";
  fullPage(`${note ? `<p class="mb-4 text-ui text-success-ink" role="status">${esc(note)}</p>` : ""}<div class="mb-4 flex gap-1"><button class="btn ${up ? "btn-quiet" : "btn-secondary"} btn-sm" id="tab-in">Sign in</button><button class="btn ${up ? "btn-secondary" : "btn-quiet"} btn-sm" id="tab-up">Create account</button></div>
    <form id="auth-form" class="space-y-3" novalidate>
      ${up ? `<div><label class="label" for="au-name">Your name</label><input id="au-name" name="name" class="input" required autocomplete="name"></div>` : ""}
      <div><label class="label" for="au-email">Work email</label><input id="au-email" name="email" type="email" class="input" required autocomplete="email" value="${esc(email)}"></div>
      <div><label class="label" for="au-pw">Password</label><input id="au-pw" name="password" type="password" class="input" required minlength="${up ? 8 : 1}" autocomplete="${up ? "new-password" : "current-password"}">${up ? '<p class="help">At least 8 characters.</p>' : ""}</div>
      <p class="form-error text-label text-danger-ink" role="alert"></p>
      <button class="btn btn-primary w-full">${up ? "Create account" : "Sign in"}</button>
    </form>
    <p class="t-help mt-4 text-center"><button class="underline" id="use-demo">Or explore the demo</button></p>`);
  document.getElementById("tab-in").onclick = () => authScreen("in");
  document.getElementById("tab-up").onclick = () => authScreen("up");
  document.getElementById("use-demo").onclick = useDemo;
  const form = document.getElementById("auth-form");
  (email && !up ? form.querySelector("[name=password]") : form.querySelector("input")).focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form).entries());
    if (!f.email || !f.password || (up && !f.name)) return errorLine(form, "Fill in every field.");
    busy(form, true); errorLine(form, "");
    const addr = f.email.trim();
    try {
      if (up ? (await api.signUp(f.name.trim(), addr, f.password)) === "verify" : (await api.signIn(addr, f.password), false)) return codeScreen(addr);
      location.reload();
    } catch (err) {
      if (err.details?.verify) return codeScreen(addr, err.message); // signed up earlier, never verified: a new code was sent
      busy(form, false); errorLine(form, err.message);
    }
  };
}

/** Confirm the email with the code Neon Auth sent. Codes last 5 minutes. */
function codeScreen(email, note = "") {
  fullPage(`<p class="text-subheading">Check your email</p>
    <p class="t-help mt-1">${note ? esc(note) + " " : ""}Enter the code we sent to <span class="font-medium text-fg">${esc(email)}</span>. It works for 5 minutes.</p>
    <form id="code-form" class="mt-4 space-y-3" novalidate>
      <div><label class="label" for="cd-code">Code</label><input id="cd-code" name="code" class="input text-center tracking-widest" required inputmode="numeric" autocomplete="one-time-code" maxlength="10" pattern="[0-9]*"></div>
      <p class="form-error text-label text-danger-ink" role="alert"></p>
      <button class="btn btn-primary w-full">Verify email</button>
    </form>
    <div class="mt-4 flex justify-between"><button class="t-help underline" id="cd-back">Use a different email</button><button class="t-help underline" id="cd-resend">Send a new code</button></div>`);
  const form = document.getElementById("code-form");
  form.querySelector("input").focus();
  document.getElementById("cd-back").onclick = () => authScreen("up");
  const resend = document.getElementById("cd-resend");
  resend.onclick = async () => {
    resend.disabled = true;
    try { await api.resendCode(email); errorLine(form, ""); resend.textContent = "Sent. Check your email"; }
    catch (err) { errorLine(form, err.message); resend.disabled = false; }
    setTimeout(() => { resend.disabled = false; resend.textContent = "Send a new code"; }, 30000);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const code = new FormData(form).get("code").replace(/\s/g, "");
    if (!/^\d{4,10}$/.test(code)) return errorLine(form, "Enter the code from the email.");
    busy(form, true); errorLine(form, "");
    try {
      if ((await api.verifyEmail(email, code)) === "verified") return authScreen("in", "Email verified. Sign in to continue.", email);
      location.reload();
    } catch (err) { busy(form, false); errorLine(form, err.message); }
  };
}

/** Adding another organization: the same About-you page and call as the first one. */
export function orgScreen() {
  if (identity) return onboarding.aboutYou(identity, { onBack: () => location.reload() });
  const first = !orgs.length;
  fullPage(`<p class="text-subheading">${first ? "Set up your organization" : "New organization"}</p>
    <p class="t-help mt-1">${first ? `Signed in as ${esc(identity?.email || "")}. ` : ""}Your team's accounts, deals and visits live here. Only people you invite can see them.</p>
    <form id="org-form" class="mt-4 space-y-3" novalidate>
      <div><label class="label" for="og-name">Organization name</label><input id="og-name" name="name" class="input" required placeholder="e.g. Northstar Automation"></div>
      <p class="form-error text-label text-danger-ink" role="alert"></p>
      <button class="btn btn-primary w-full">Create organization</button>
    </form>
    <div class="mt-4 flex justify-between"><button class="t-help underline" id="org-back">${first ? "Sign out" : "Back"}</button><button class="t-help underline" id="use-demo">Explore the demo</button></div>`);
  document.getElementById("use-demo").onclick = useDemo;
  document.getElementById("org-back").onclick = first ? signOut : () => location.reload();
  const form = document.getElementById("org-form");
  form.querySelector("input").focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const name = new FormData(form).get("name").trim();
    if (!name) return errorLine(form, "Give it a name.");
    busy(form, true);
    try { const { organization } = await api.call("POST", "/orgs", { name }); api.setOrg(organization.id); location.reload(); }
    catch (err) { busy(form, false); errorLine(form, err.message); }
  };
}

// ---------- load an org ----------
const STAGE_IDS = { "Discovery": "discovery", "Solution & spec": "spec", "Proposal": "proposal", "Negotiation": "negotiation", "Won": "won", "Lost": "lost" };
const ROLE_KEYS = { owner: "owner", admin: "admin", manager: "manager", member: "rep" };
const SOURCE = { manual: "rep", voice: "voice", ai: "agent", system: "automation", import: "rep" };
const ORIGIN = { rep: "manual", voice: "voice", agent: "ai", automation: "system" };
const STANCE = { positive: "supporter", neutral: "neutral", negative: "skeptic", unknown: "unknown" };
const SENTIMENT = { supporter: "positive", neutral: "neutral", skeptic: "negative", blocker: "negative", unknown: "unknown" };
const SENIORITY_IN = { c_level: "senior", vp: "senior", director: "senior", manager: "manager", individual: "individual", other: "individual" };
const SENIORITY_OUT = { senior: "director", manager: "manager", individual: "individual" };
const CHANNELS = ["email", "phone", "whatsapp", "in_person", "linkedin"];
const VISIT_IN = { planned: "planned", checked_in: "checked_in", completed: "done", skipped: "skipped", cancelled: "cancelled" };
const VISIT_OUT = { planned: "planned", checked_in: "checked_in", done: "completed", skipped: "skipped", cancelled: "cancelled" };
const CATEGORY = (t) => /stage|deal/.test(t) ? "pipeline" : /visit/.test(t) ? "field" : /task/.test(t) ? "work" : /quote|order/.test(t) ? "commercial" : "engagement";

/** Field rules and meeting settings the app needs before the org has saved any of its own. */
const ORG_DEFAULTS = { notetaker: "Tayra Notetaker", domains: [], sharedInboxes: [], priceReasonRequired: true, dealMap: true, geofenceM: 300,
  visitEvery: { A: 14, B: 30, C: 60 }, meetings: { video: false, autoJoin: true, internal: false, internalActions: false } };
let stageServerId = {}, stageClientId = {}, pipelineId = null, currency = "INR";
const localKey = () => `fieldcrm.cloud.${current.id}`;

async function snapshot() {
  const list = (path, key) => api.org("GET", path).then((r) => r[key]);
  const [o, members, pipelines, companies, sites, assets, contacts, deals, dealContacts, tasks, visits, notes, quotes, activities] = await Promise.all([
    api.org("GET", ""), list("/members", "members").catch(() => null), list("/pipelines", "pipelines"),
    list("/companies?limit=500", "companies"), list("/sites?limit=500", "sites"), list("/assets?limit=500", "assets"),
    list("/contacts?limit=500", "contacts"), list("/deals?limit=500", "deals"), list("/deal-contacts", "deal_contacts"),
    list("/tasks?limit=500", "tasks"), list("/visits?limit=500", "visits"), list("/notes?limit=500", "notes"),
    list("/quotes?limit=500", "quotes"), list("/activities?limit=300", "activities")]);
  const setup = await api.org("GET", "/setup").catch(() => null);
  return { o, members, pipelines, companies, sites, assets, contacts, deals, dealContacts, tasks, visits, notes, quotes, activities, setup };
}

function build(x) {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(localKey()) || "null"); } catch {}
  const byId = (rows) => Object.fromEntries((rows || []).map((r) => [r.id, r]));
  const L = { deals: byId(local?.deals), contacts: byId(local?.contacts), accounts: byId(local?.accounts), tasks: byId(local?.tasks), visits: byId(local?.visits) };

  // The org's pipeline becomes the app's stages, with the database's gates.
  const pipe = x.pipelines.find((p) => p.is_default) || x.pipelines[0];
  pipelineId = pipe?.id; stageServerId = {}; stageClientId = {};
  for (const p of x.pipelines) for (const s of p.stages) stageClientId[s.id] = STAGE_IDS[s.name] || s.id;
  const stages = (pipe?.stages || []).map((s) => ({ id: stageClientId[s.id], serverId: s.id, name: s.name, prob: s.probability ?? 0, kind: s.kind, gate: s.gate || {} }));
  for (const s of stages) stageServerId[s.id] = s.serverId;
  st.useStages(stages);
  currency = x.o.organization.default_currency || "INR";

  const meRow = x.o.me;
  const people = x.members || [{ ...meRow, role: x.o.role, status: "active" }];
  const users = people.map((m) => {
    const roleKey = ROLE_KEYS[m.role] || "rep";
    return { id: m.id, name: m.name, email: m.email, title: m.title || "", phone: "", initials: (m.name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase(),
      role: roleKey === "rep" ? "rep" : roleKey === "manager" ? "manager" : "admin", roleKey, region: "", managerId: m.manager_id || null, status: m.status || "active" };
  });

  const sitesOf = {};
  for (const s of x.sites) (sitesOf[s.company_id] ||= []).push({ id: s.id, name: s.name, city: s.address?.city || "", lat: s.lat ?? 12.97, lng: s.lng ?? 77.59 });
  const assetsOf = {};
  for (const a of x.assets) (assetsOf[a.company_id] ||= []).push({ model: a.make_model, installed: a.installed_on || "", condition: a.condition || "", plan: a.stated_plans || "", competitor: a.is_competitor });
  const accounts = x.companies.map((c) => ({ id: c.id, name: c.name, industry: c.custom_fields?.industry || "", tier: c.custom_fields?.tier || "C",
    ownerId: c.owner_user_id, classification: c.classification || "prospect", domain: c.domain || "", custom: c.custom_fields?.custom || {},
    sites: sitesOf[c.id] || [], assets: assetsOf[c.id] || [] }));

  const contacts = x.contacts.map((c) => {
    const was = L.contacts[c.id] || {};
    return { id: c.id, accountId: c.company_id, name: c.full_name || c.email || "Unnamed", title: c.title || "", department: c.department || "", email: c.email || "",
      phone: c.phone || "", whatsapp: c.whatsapp || c.phone || "", linkedin: c.linkedin_url || "", preferred: c.preferred_channel || "phone",
      seniority: SENIORITY_IN[c.seniority] || "individual", ownerId: c.owner_user_id, dnc: !!c.do_not_contact, consent: { email: c.email ? "granted" : "unknown", whatsapp: "unknown" },
      lastContactedAt: was.lastContactedAt || null, createdAt: c.created_at, custom: c.custom_fields || {}, archived: false };
  });

  const committee = {};
  for (const k of x.dealContacts) (committee[k.deal_id] ||= []).push(k);
  const quotesOf = {};
  for (const q of x.quotes) (quotesOf[q.deal_id] ||= []).push(q);
  const notesOf = {};
  for (const n of x.notes) if (n.deal_id) (notesOf[n.deal_id] ||= []).push(n);
  const deals = x.deals.map((d) => {
    const was = L.deals[d.id] || {};
    const amount = d.amount == null ? 0 : +d.amount;
    const wasLines = was.lines && Math.round(was.lines.reduce((s, l) => s + l.qty * l.price * (1 - (l.discount || 0) / 100), 0)) === Math.round(amount) ? was.lines : null;
    const wasK = Object.fromEntries((was.stakeholders || []).map((k) => [k.contactId, k]));
    const wasQ = Object.fromEntries((was.quotes || []).map((q) => [q.id, q]));
    const acc = sitesOf[d.company_id] || [];
    return { id: d.id, name: d.name, accountId: d.company_id, siteId: was.siteId && acc.some((s) => s.id === was.siteId) ? was.siteId : acc[0]?.id || null,
      ownerId: d.owner_user_id, stage: stageClientId[d.stage_id] || d.stage_id, stageEnteredAt: d.stage_changed_at || d.created_at,
      closeDate: d.close_date || "", competitor: (d.competitors || [])[0] || null, nextStep: d.next_step || "", custom: d.custom_fields || {},
      lines: wasLines || (amount ? [{ sku: "", name: "Deal value", qty: 1, price: amount, discount: 0 }] : []),
      stakeholders: (committee[d.id] || []).map((k) => ({ contactId: k.contact_id, role: k.role_key || "influencer", influence: k.influence || "medium",
        sentiment: SENTIMENT[k.stance] || "unknown", met: wasK[k.contact_id]?.met || false, lastTouch: k.last_engaged_at || wasK[k.contact_id]?.lastTouch || null })),
      quotes: (quotesOf[d.id] || []).sort((a, b) => a.version - b.version).map((q) => ({ id: q.id, version: q.version, status: q.status,
        discount: wasQ[q.id]?.discount ?? 0, reason: wasQ[q.id]?.reason || "", sentAt: wasQ[q.id]?.sentAt || (q.status === "sent" ? q.created_at : null), expiresAt: q.valid_until })),
      memory: (notesOf[d.id] || []).map((n) => ({ id: n.id, text: n.note_text, source: n.created_by ? `Note by ${users.find((u) => u.id === n.created_by)?.name || "a teammate"}` : "Note" })),
      specs: was.specs || [], trials: was.trials || [], plan: was.plan || [], commitments: was.commitments || [], order: was.order || null, aiRead: was.aiRead || null };
  });

  const tasks = x.tasks.map((t) => ({ id: t.id, title: t.task_title, dealId: t.deal_id, ownerId: t.assigned_to, due: t.due_date || st.today(),
    priority: t.priority || "medium", source: SOURCE[t.origin] || "rep", status: t.status === "done" ? "done" : "open", needsReview: L.tasks[t.id]?.needsReview || false }));
  const visits = x.visits.map((v) => ({ id: v.id, accountId: v.company_id, siteId: v.site_id, dealId: v.deal_id, ownerId: v.user_id, start: v.planned_at,
    purpose: v.objective || "", status: VISIT_IN[v.status] || "planned", notes: v.outcome || "", checkInAt: v.check_in_at, checkOutAt: v.check_out_at }));
  const events = x.activities.map((a) => ({ id: a.id, entity: a.deal_id ? "deal" : a.contact_id ? "contact" : "account", entityId: a.deal_id || a.contact_id || a.company_id || a.lead_id,
    event_type: a.activity_type, event_category: CATEGORY(a.activity_type), source: SOURCE[a.origin] || "rep", occurred_at: a.created_at, summary: a.description, actorId: a.actor_user_id, metadata: a.meta || {} }));

  const o = x.o.organization;
  const s = {
    // This browser's extras for the org (settings, approvals, chat…) unless the server owns the key below.
    ...(local || { aiContext: {}, orgContext: { offering: "", icp: "", segments: [], geography: [], competitors: [], internal: "" }, customFields: [], integrations: {}, sharedChannels: {},
      products: [], approvals: [], chat: [], settings: { repDiscountLimit: 10, currency, agents: { followup: "draft", crm: "propose", guard: "act", briefing: "act" } } }),
    cloud: true, version: 2, me: meRow.id, perms: x.o.permissions, users, accounts, contacts, deals, tasks, visits, events,
  };
  s.org = { ...ORG_DEFAULTS, ...(local?.org || {}), name: o.name, industry: o.industry || "", currency, timezone: o.timezone || "Asia/Kolkata",
    country: o.country || "", dateFormat: o.date_format || "DD/MM/YYYY", numberFormat: o.number_format || "en-IN", workingDays: o.working_days || [1, 2, 3, 4, 5],
    visitLabel: o.visit_label || "Visit", dealsEnabled: o.deals_enabled !== false, headquarters: o.headquarters || null, regions: o.sales_regions || [] };
  if (x.setup) applySetup(s, x.setup, o);
  st.ensureAdmin(s);
  s.sectors = [...new Set([...(s.sectors || []), ...accounts.map((a) => a.industry).filter(Boolean)])];
  return s;
}

async function enterOrg() {
  const state = build(await snapshot());
  st.enterCloud(state, remote, localKey());
}

// The setup the server holds (from onboarding or Settings) replaces this browser's copy of it.
const UI_TYPE = { long_text: "text", currency: "number", multi_select: "select", url: "text", email: "text", phone: "text" };
const UI_OBJECT = { company: "account", contact: "contact", deal: "deal", visit: "visit" };
function applySetup(s, x, o) {
  if (x.fields.length) s.customFields = x.fields.filter((f) => UI_OBJECT[f.object_type]).map((f) => ({ id: f.id, object: UI_OBJECT[f.object_type], key: f.key, label: f.label,
    type: UI_TYPE[f.field_type] || f.field_type, fieldType: f.field_type, options: f.options || [], required: !!f.required, accountTypes: f.account_types || [], server: true }));
  if (x.products.length) s.products = x.products.filter((p) => !p.archived_at).map((p) => ({ id: p.id, sku: p.sku, name: p.name, unit: p.unit, category: p.category || "",
    price: Number(p.prices?.[currency] ?? Object.values(p.prices || {})[0] ?? 0) }));
  const c = x.context;
  if (c) s.orgContext = { offering: c.offering || "", icp: c.icp || "", segments: c.customer_segments || [], geography: c.target_geography || [],
    competitors: c.competitors || [], internal: c.internal_notes || "" };
  if (x.territories.length) s.territories = x.territories;
  s.settings = { ...s.settings, currency, ...(o.discount_approval_pct != null ? { repDiscountLimit: Number(o.discount_approval_pct) } : {}) };
  if (x.me?.briefing_time) s.briefTime = x.me.briefing_time.slice(0, 5);
}

// ---------- after a refused write: reload what the server has ----------
let resyncing = null;
function resync() {
  // Reload only once every queued write has gone out, so the reload includes them.
  const settled = () => { const q = queue; return q.then(() => (q === queue ? snapshot() : settled())); };
  resyncing ||= settled().then((x) => st.replaceState(build(x))).catch(() => {}).finally(() => { resyncing = null; });
  return resyncing;
}
function fail(err) {
  toast(err.status === 0 ? err.message : `Not saved: ${err.message}`, "danger");
  setTimeout(resync, 0);
}
// Writes go out in order, one at a time, so a record is always created before it is changed.
let queue = Promise.resolve();
const send = (method, path, body, onError = fail) => {
  queue = queue.then(() => api.org(method, path, body)).catch(onError);
  return queue;
};

// ---------- writes ----------
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const nameParts = (n) => { const p = (n || "").trim().split(/\s+/); return { first_name: p[0] || null, last_name: p.slice(1).join(" ") || null }; };
const dealValue = (d) => Math.round(st.dealValue(d) * 100) / 100;
const companyBody = (a) => ({ name: a.name, domain: a.domain || null, classification: a.classification || "prospect", owner_user_id: a.ownerId || null,
  custom_fields: { industry: a.industry || "", tier: a.tier || "C", custom: a.custom || {} } });
const siteBody = (a, x) => ({ id: x.id, company_id: a.id, name: x.name, address: { city: x.city || "" }, lat: +x.lat || null, lng: +x.lng || null });
const contactBody = (c) => ({ ...nameParts(c.name), company_id: c.accountId || null, title: c.title || null, department: c.department || null,
  email: c.email || null, phone: c.phone || null, whatsapp: c.whatsapp || null, linkedin_url: c.linkedin || null,
  preferred_channel: CHANNELS.includes(c.preferred) ? c.preferred : null, seniority: SENIORITY_OUT[c.seniority] || "other",
  owner_user_id: c.ownerId || null, do_not_contact: !!c.dnc, custom_fields: c.custom || {} });
const dealBody = (d) => ({ name: d.name, amount: dealValue(d), close_date: d.closeDate || null, next_step: d.nextStep || null,
  competitors: d.competitor ? [d.competitor] : [], owner_user_id: d.ownerId || null, custom_fields: d.custom || {} });

/** What this browser keeps for an org: only the parts the API doesn't store yet, never its records. */
function localPart(s) {
  const { users, accounts, contacts, deals, tasks, visits, events, perms, cloud, me, ...rest } = s;
  return {
    ...rest,
    deals: deals.map((d) => ({ id: d.id, siteId: d.siteId, lines: d.lines, specs: d.specs, trials: d.trials, plan: d.plan, commitments: d.commitments, order: d.order, aiRead: d.aiRead,
      stakeholders: d.stakeholders.filter((k) => k.met).map((k) => ({ contactId: k.contactId, met: k.met })),
      quotes: d.quotes.map((q) => ({ id: q.id, discount: q.discount, reason: q.reason, sentAt: q.sentAt })) })),
    contacts: contacts.filter((c) => c.lastContactedAt).map((c) => ({ id: c.id, lastContactedAt: c.lastContactedAt })),
    tasks: tasks.filter((t) => t.needsReview).map((t) => ({ id: t.id, needsReview: true })),
  };
}

const remote = {
  localPart,
  createAccount: (a) => { send("POST", "/companies", { id: a.id, ...companyBody(a) }); for (const x of a.sites) send("POST", "/sites", siteBody(a, x)); },
  updateAccount: (a) => send("PATCH", `/companies/${a.id}`, companyBody(a)),
  addSite: (a, x) => send("POST", "/sites", siteBody(a, x)),
  addAsset: (a, x) => send("POST", "/assets", { company_id: a.id, make_model: x.model, is_competitor: !!x.competitor, stated_plans: x.plan || null }),
  createContact: (c) => send("POST", "/contacts", { id: c.id, ...contactBody(c) }),
  updateContact: (c) => send("PATCH", `/contacts/${c.id}`, contactBody(c)),
  createDeal: (d) => send("POST", "/deals", { id: d.id, ...dealBody(d), company_id: d.accountId, pipeline_id: pipelineId, stage_id: stageServerId[d.stage], currency }),
  updateDeal: (d) => send("PATCH", `/deals/${d.id}`, dealBody(d)),
  moveStage: (d, to, revert) => send("POST", `/deals/${d.id}/stage`, { stageId: stageServerId[to] }, (err) => {
    if (err.status === 422) {
      revert();
      const what = (err.details || []).map((m) => m.type === "field" ? (m.key === "amount" ? "a deal value" : m.key === "close_date" ? "a close date" : m.key)
        : m.type === "contact_role" ? `the ${String(m.key).replace(/_/g, " ")}` : m.type === "next_step" ? "a next step" : m.type === "approved_quote" ? "a sent quote" : m.key || m.type);
      toast(`Can't move to ${st.stage(to).name} yet: it needs ${what.join(", ") || "more information"}.`, "danger");
    } else fail(err);
  }),
  setStakeholder: (d, k) => send("PUT", `/deals/${d.id}/contacts/${k.contactId}`, clean({ role_key: k.role || null, influence: k.influence || null,
    stance: STANCE[k.sentiment] || "unknown", last_engaged_at: k.lastTouch || null })),
  addNote: (dealId, n) => send("POST", "/notes", { id: n.id, deal_id: dealId, note_text: n.text }),
  createTask: (t) => send("POST", "/tasks", { id: t.id, task_title: t.title, due_date: t.due || null, priority: t.priority || "medium",
    assigned_to: t.ownerId || null, deal_id: t.dealId || null, origin: ORIGIN[t.source] || "manual" }),
  updateTask: (t) => send("PATCH", `/tasks/${t.id}`, { status: t.status === "done" ? "done" : "open" }),
  createVisit: (v) => send("POST", "/visits", { id: v.id, user_id: v.ownerId, company_id: v.accountId, site_id: v.siteId, deal_id: v.dealId || null,
    planned_at: v.start, objective: v.purpose || null }),
  updateVisit: (v) => send("PATCH", `/visits/${v.id}`, clean({ status: VISIT_OUT[v.status], check_in_at: v.checkInAt || undefined,
    check_out_at: v.checkOutAt || undefined, outcome: v.notes || undefined })),
  createQuote: (d, q) => send("POST", "/quotes", { id: q.id, deal_id: d.id, version: q.version, status: q.status, currency, valid_until: q.expiresAt || null }),
  updateQuote: (q) => send("PATCH", `/quotes/${q.id}`, { status: q.status }),
};
