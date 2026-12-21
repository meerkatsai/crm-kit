// Field CRM: shell, router and event delegation.
// Tailwind sees these dynamic class names here: bg-success-tint text-success-ink bg-danger-tint text-danger-ink bg-pending-tint text-pending-ink bg-info-tint text-info-ink bg-violet-tint text-violet-ink
import * as st from "./store.js";
import * as ai from "./ai.js";
import { esc, I, avatar, toast, openSheet, closeOverlay, openModal, modalHead } from "./ui.js";
import * as today from "./views/today.js";
import * as pipeline from "./views/pipeline.js";
import * as deal from "./views/deal.js";
import * as accounts from "./views/accounts.js";
import * as visits from "./views/visits.js";
import * as tasks from "./views/tasks.js";
import * as approvals from "./views/approvals.js";
import * as ask from "./views/ask.js";
import * as activity from "./views/activity.js";
import * as live from "./views/live.js";
import * as settings from "./views/settings.js";
import * as contacts from "./views/contacts.js";
import * as cloud from "./cloud.js";
import * as staffOnboarding from "./views/staff_onboarding.js";

const MODS = [today, pipeline, deal, accounts, contacts, visits, tasks, approvals, ask, activity, live, settings, staffOnboarding];
const merge = (k) => Object.assign({}, ...MODS.map((m) => m[k] || {}));
const ACTIONS = merge("actions"), CHANGES = merge("changes"), INPUTS = merge("inputs"), SUBMITS = merge("submits");

const NAV = [
  ["today", "Today", "home"], ["pipeline", "Pipeline", "kanban"], ["visits", "Visits", "route"], ["accounts", "Accounts", "building"], ["contacts", "Contacts", "users"],
  ["tasks", "Action items", "checksq"], ["approvals", "Human Command", "shield"], ["ask", "Ask", "sparkles"],
];
const NAV2_BASE = [["activity", "Activity", "activity"], ["live", "Meerkats live", "db"], ["settings", "Settings", "settings"]];
// Meerkats staff also see every organization's onboarding calls.
const NAV2 = [];
const setStaffNav = () => NAV2.splice(0, NAV2.length, ...NAV2_BASE.slice(0, 2), ...(cloud.info().identity?.staff ? [["onboarding-calls", "Onboarding calls", "phone"]] : []), NAV2_BASE[2]);
setStaffNav();
// Sidebar: always on screen. Collapsed = icon rail. Preference remembered per browser; first visit collapses on narrow screens.
let collapsed = (() => { try { const v = localStorage.getItem("fieldcrm.sidebar"); if (v) return v === "collapsed"; } catch {} return window.innerWidth < 900; })();
function setCollapsed(v) { collapsed = v; try { localStorage.setItem("fieldcrm.sidebar", v ? "collapsed" : "open"); } catch {} render(); }

settings.setNavSource(() => [...NAV, ...NAV2]);
const hidden = () => settings.prefsOf().hidden;
const route = () => {
  const h = decodeURIComponent(location.hash.slice(1)) || settings.prefsOf().start || "today";
  if (h.startsWith("deal-")) return { name: "pipeline", view: () => deal.render(h.slice(5)), title: "Deal" };
  if (h.startsWith("account-")) return { name: "accounts", view: () => accounts.renderAccount(h.slice(8)), title: "Account" };
  if (h.startsWith("contact-")) return { name: "contacts", view: () => contacts.renderContact(h.slice(8)), title: "Contact" };
  if (h.startsWith("settings")) return { name: "settings", view: () => settings.render(h.slice(9) || "profile"), title: "Settings" };
  if (h.startsWith("onboarding-calls") && cloud.info().identity?.staff) return { name: "onboarding-calls", view: () => staffOnboarding.render(h.slice(17) || null), title: "Onboarding calls" };
  const map = { today, pipeline, visits, accounts, contacts, tasks, approvals, ask, activity, live, settings };
  const m = map[h] || today; const name = map[h] ? h : "today";
  return { name, view: () => m.render(), title: [...NAV, ...NAV2].find((n) => n[0] === name)?.[1] || "Today" };
};

function counts() {
  const s = st.state(), t = st.today();
  const pend = s.approvals.filter((a) => a.status === "pending" && (a.queue === "org" ? st.allowed("admin.approve") : st.isManager() || !a.dealId || st.deal(a.dealId)?.ownerId === s.me)).length;
  const overdue = st.scope(s.tasks).filter((x) => x.status === "open" && x.due < t).length;
  return { approvals: pend, tasks: overdue };
}

function navHtml(active) {
  const c = counts(); const s = st.state(); const u = st.me();
  const tip = (l) => (collapsed ? `title="${esc(l)}" aria-label="${esc(l)}"` : "");
  const item = ([k, l, ic]) => `<a href="#${k}" class="nav-item relative ${active === k ? "nav-item-active" : ""}" ${active === k ? 'aria-current="page"' : ""} ${tip(l)}>${I(ic)}<span class="nav-label truncate">${l}</span>${c[k] ? `<span class="nav-count count ml-auto ${k === "approvals" ? "bg-brand-tint text-info-ink" : "bg-danger-tint text-danger-ink"}">${c[k]}</span>` : ""}</a>`;
  const toggle = `<button class="btn btn-quiet btn-sm btn-icon shrink-0" data-action="toggle-sidebar" aria-label="${collapsed ? "Expand sidebar" : "Collapse sidebar"}" aria-expanded="${!collapsed}" title="${collapsed ? "Expand sidebar" : "Collapse sidebar"} ([)">${I(collapsed ? "panelOpen" : "panelClose")}</button>`;
  return `<div class="flex items-center gap-2 px-1 pb-3 ${collapsed ? "flex-col" : ""}"><span class="grid size-7 shrink-0 place-items-center rounded-btn bg-ink text-label font-semibold text-white" title="Field CRM">F</span>
      <div class="side-only min-w-0 flex-1"><p class="truncate text-body font-medium">Field CRM</p><p class="truncate text-caption text-fg-subtle">${esc(s.org.name)} · ${st.isCloud() ? "live" : "demo"}</p></div>${toggle}</div>
    <button class="input-group mb-2 h-8 w-full text-left text-fg-subtle ${collapsed ? "justify-center px-0" : ""}" data-action="open-voice" ${tip("Talk to Tayra (V)")}>${I("mic", "size-3.5 shrink-0")}<span class="side-only flex-1 text-ui">Talk to Tayra</span><span class="side-only kbd">V</span></button>
    <nav class="space-y-0.5" aria-label="Main">${NAV.filter(([k]) => !hidden().includes(k)).map(item).join("")}<p class="nav-section">Backend</p>${collapsed ? '<div class="mx-2 my-2 h-px bg-line"></div>' : ""}${NAV2.filter(([k]) => !hidden().includes(k)).map(item).join("")}</nav>
    ${collapsed
      ? `<button class="mt-auto grid place-items-center pt-3" data-action="toggle-sidebar" title="Viewing as ${esc(u.name)}. Expand to switch." aria-label="Viewing as ${esc(u.name)}. Expand to switch.">${avatar(u.name)}</button>`
      : st.isCloud() ? accountCard(u) : `<div class="mt-auto card-muted p-3">
      <label class="label" for="as-user">Viewing as</label>
      <select id="as-user" class="select input-quiet h-8 text-ui" data-change="as-user">${s.users.filter((x) => x.status === "active").map((x) => `<option value="${x.id}" ${x.id === s.me ? "selected" : ""}>${esc(x.name)} · ${esc(st.role(x.roleKey)?.name || x.role)}</option>`).join("")}</select>
      <p class="mt-2 flex items-center gap-1.5 text-caption text-fg-subtle" id="ai-state">${I("sparkles", "size-3")}Checking Claude…</p>
      <button class="btn btn-secondary btn-sm mt-2 w-full" data-action="leave-demo">Sign in to use your own data</button></div>`}`;
}

/** Signed in: who you are, which org, switch org, sign out. */
function accountCard(u) {
  const { identity, orgs, current } = cloud.info();
  return `<div class="mt-auto card-muted p-3">
    <p class="truncate text-ui font-medium">${esc(u.name)}</p><p class="truncate text-caption text-fg-subtle">${esc(identity?.email || "")} · ${esc(st.role(u.roleKey)?.name || "")}</p>
    ${orgs.length > 1 ? `<label class="label mt-2" for="org-pick">Organization</label><select id="org-pick" class="select input-quiet h-8 text-ui" data-change="switch-org">${orgs.map((o) => `<option value="${o.id}" ${o.id === current?.id ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select>` : ""}
    <p class="mt-2 flex items-center gap-1.5 text-caption text-fg-subtle" id="ai-state">${I("sparkles", "size-3")}Checking Claude…</p>
    <div class="mt-2 flex gap-1.5"><button class="btn btn-secondary btn-sm flex-1" data-action="new-org">New org</button><button class="btn btn-quiet btn-sm flex-1" data-action="sign-out">Sign out</button></div></div>`;
}

let lastRoute = "";
function render() {
  const r = route();
  const focus = document.activeElement; const fKey = focus?.dataset?.input || focus?.id; const sel = focus && "selectionStart" in focus ? [focus.selectionStart, focus.selectionEnd] : null;
  const side = document.getElementById("sidebar");
  side.classList.toggle("is-collapsed", collapsed);
  side.innerHTML = navHtml(r.name);
  document.getElementById("page-title").textContent = r.title;
  const u = st.me(); document.getElementById("me-avatar").innerHTML = avatar(u.name);
  const main = document.getElementById("main");
  main.innerHTML = r.view();
  const key = location.hash;
  if (key !== lastRoute) { main.scrollTop = 0; lastRoute = key; }
  else if (fKey) { const el = document.querySelector(`[data-input="${fKey}"]`) || document.getElementById(fKey); if (el) { el.focus(); if (sel && "setSelectionRange" in el) try { el.setSelectionRange(...sel); } catch {} } }
  updateAiState();
}
window.__rerender = render;

let aiOn = null;
async function updateAiState() {
  if (aiOn === null) { aiOn = "pending"; aiOn = await ai.aiAvailable(); }
  const el = document.getElementById("ai-state"); if (!el || aiOn === "pending") return;
  el.innerHTML = `${I("sparkles", "size-3")}${aiOn ? "Claude is on for AI features" : "Claude unavailable: rule-based fallbacks"}`;
}

// ---------- voice / quick command ----------
let vState = { text: "", parsed: null, busy: false };
function voiceSheet() {
  const s = st.state(); const p = vState.parsed;
  const deals = st.scope(s.deals).filter((d) => !["won", "lost"].includes(d.stage));
  const dict = visits.dictation();
  return `<div class="flex items-center justify-between border-b border-line px-5 py-4"><div><p class="text-subheading">Talk to Tayra</p><p class="t-help">Say what happened. Nothing is saved until you confirm.</p></div><button class="btn btn-quiet btn-sm btn-icon" data-action="close-overlay" aria-label="Close">${I("x")}</button></div>
  <div class="flex-1 space-y-4 overflow-auto px-5 py-4">
    <div><div class="mb-1.5 flex items-center justify-between"><label class="label mb-0" for="vc-text">You said</label>${dict ? `<button class="btn btn-secondary btn-sm" data-action="dictate" data-id="vc-text">${I("mic", "size-3.5")}<span>Dictate</span></button>` : ""}</div>
      <textarea id="vc-text" class="textarea min-h-28" placeholder="e.g. Remind me to send the ROI sheet to Meera tomorrow">${esc(vState.text)}</textarea>
      <div class="mt-2 flex flex-wrap gap-1.5">${["Add a note to Sahyadri: Deepa wants install before March", "Remind me to call Anita at Kaveri tomorrow", "Move Coastal to Solution & spec", "Which deals are at risk?"].map((x) => `<button class="tag hover:border-line-strong" data-action="vc-example" data-q="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>
    ${p ? `<div class="card-muted space-y-3"><p class="t-overline">Understood</p><p class="text-body font-medium">${esc(p.confirm_line || p.intent)}</p>
      <div class="grid gap-3 sm:grid-cols-2"><div><label class="label" for="vc-intent">Action</label><select id="vc-intent" class="select">${[["add_note", "Add note"], ["create_task", "Create task"], ["move_stage", "Move stage"], ["ask", "Ask a question"]].map(([k, l]) => `<option value="${k}" ${p.intent === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div><label class="label" for="vc-deal">Deal</label><select id="vc-deal" class="select"><option value="">None</option>${deals.map((d) => `<option value="${d.id}" ${p.deal_id === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>
        <div class="sm:col-span-2"><label class="label" for="vc-body">Text</label><input id="vc-body" class="input" value="${esc(p.text)}"></div>
        <div><label class="label" for="vc-stage">Stage (for moves)</label><select id="vc-stage" class="select"><option value="">—</option>${st.STAGES.map((x) => `<option value="${x.id}" ${p.stage === x.id ? "selected" : ""}>${x.name}</option>`).join("")}</select></div>
        <div><label class="label" for="vc-due">Due in days (for tasks)</label><input id="vc-due" type="number" min="0" class="input" value="${p.due_in_days ?? 1}"></div></div>
      ${p._fallback ? '<p class="help">Rule-based reading: Claude isn\'t available in this view. Check the fields.</p>' : ""}</div>` : ""}
  </div>
  <div class="flex justify-end gap-2 border-t border-line bg-surface-muted px-5 py-3"><button class="btn btn-secondary" data-action="close-overlay">Cancel</button>
    ${p ? `<button class="btn btn-secondary" data-action="vc-parse">Re-read</button><button class="btn btn-cta" data-action="vc-confirm">Confirm</button>` : `<button class="btn btn-primary" data-action="vc-parse" ${vState.busy ? "disabled" : ""}>${vState.busy ? "Reading…" : "Continue"}</button>`}</div>`;
}
function openVoice() { vState = { text: "", parsed: null, busy: false }; openSheet(voiceSheet()); setTimeout(() => document.getElementById("vc-text")?.focus(), 30); }
const reVoice = () => { const t = document.getElementById("vc-text"); if (t) vState.text = t.value; const sh = document.querySelector("aside.sheet"); if (sh) sh.innerHTML = voiceSheet(); };

Object.assign(ACTIONS, {
  "open-voice": () => openVoice(),
  "vc-example": (el) => { const t = document.getElementById("vc-text"); if (t) t.value = el.dataset.q; vState.parsed = null; reVoice(); },
  "vc-parse": async () => {
    const t = document.getElementById("vc-text").value.trim(); if (!t) return toast("Say or type something first", "danger");
    vState.text = t; vState.busy = true; vState.parsed = null; reVoice();
    vState.parsed = await ai.parseCommand(t); vState.busy = false; reVoice();
  },
  "vc-confirm": async () => {
    const intent = document.getElementById("vc-intent").value, dealId = document.getElementById("vc-deal").value, text = document.getElementById("vc-body").value.trim();
    const stage = document.getElementById("vc-stage").value, due = +document.getElementById("vc-due").value || 0;
    if (intent === "ask") { closeOverlay(); location.hash = "ask"; setTimeout(() => ask.askQuestion(text || vState.text), 50); return; }
    if (!dealId && intent !== "create_task") return toast("Pick the deal this is about", "danger");
    if (dealId) st.log(dealId, "voice.command", "field", `Voice: "${vState.text.slice(0, 100)}"`, { source: "voice" });
    if (intent === "add_note") { st.addNote(dealId, text, "voice"); toast("Note saved to the deal"); }
    if (intent === "create_task") { st.addTask({ title: text, dealId: dealId || null, due: new Date(Date.now() + due * 864e5).toLocaleDateString("en-CA"), source: "voice", priority: "medium" }); toast("Task created"); }
    if (intent === "move_stage") { if (!stage) return toast("Pick the stage", "danger"); closeOverlay(); pipeline.tryMove(dealId, stage); return; }
    closeOverlay();
  },
  "close-overlay": () => closeOverlay(),
  "toggle-task": (el) => st.toggleTask(el.dataset.id),
  "open-deal": (el) => { location.hash = `deal-${el.dataset.id}`; },
  "toggle-sidebar": () => setCollapsed(!collapsed),
  "sign-out": () => cloud.signOut(),
  "new-org": () => cloud.orgScreen(),
  "leave-demo": () => cloud.leaveDemo(),
  "play-briefing": async (el) => {
    const text = ai.briefingText();
    openModal(`${modalHead("Morning briefing")}<div class="modal-body"><p class="text-body-lg leading-relaxed"></p></div><div class="modal-foot"><button class="btn btn-secondary" data-action="close-overlay">Close</button></div>`, { close: () => { try { tts?.stop(); } catch {} } });
    document.querySelector(".modal .modal-body p").textContent = text;
    if (tts) tts.speak(text).catch((e) => { if (e?.code === "not_granted") tts = null; });
  },
});
Object.assign(CHANGES, { "as-user": (v) => { st.setMe(v); toast(`Viewing as ${st.me().name}`); }, "switch-org": (v) => cloud.switchOrg(v) });

let tts = null;
(async () => { try { if (window.claude?.use) tts = await window.claude.use("tts"); } catch { tts = null; } })();

// ---------- event delegation ----------
const formObj = (form) => Object.fromEntries(new FormData(form).entries());
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-action]"); if (!el) return;
  const link = e.target.closest("a[href]");
  if (link && link !== el && el.contains(link)) return; // let inner links navigate
  const fn = ACTIONS[el.dataset.action]; if (!fn) return;
  if (el.tagName === "A" && el.dataset.action === "close-overlay") { closeOverlay(); return; }
  if (el.tagName === "BUTTON" || el.tagName === "A") e.preventDefault();
  const r = await fn(el, e); if (r === true) render();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.getElementById("overlay").innerHTML) return closeOverlay();
  const t = e.target;
  if (e.key === "Enter" && t.matches?.("[data-action][tabindex]")) { e.preventDefault(); t.click(); }
  if (e.key === "[" && !e.metaKey && !e.ctrlKey && !t.closest?.("input,textarea,select,[contenteditable]") && !document.getElementById("overlay").innerHTML) { e.preventDefault(); setCollapsed(!collapsed); }
  if (e.key.toLowerCase() === "v" && !e.metaKey && !e.ctrlKey && !t.closest?.("input,textarea,select,[contenteditable]") && !document.getElementById("overlay").innerHTML) { e.preventDefault(); openVoice(); }
});
document.addEventListener("change", (e) => { const el = e.target.closest("[data-change]"); if (!el) return; const fn = CHANGES[el.dataset.change]; if (fn) { Promise.resolve(fn(el.value, el)).then(() => render()); } });
document.addEventListener("input", (e) => { const el = e.target.closest("[data-input]"); if (!el) return; const fn = INPUTS[el.dataset.input]; if (fn) { fn(el.value, el); render(); } });
document.addEventListener("submit", async (e) => { const f = e.target.closest("form[data-submit]"); if (!f) return; e.preventDefault(); const fn = SUBMITS[f.dataset.submit]; if (fn) { await fn(formObj(f), f); } });

// drag & drop on the pipeline board
let dragId = null;
document.addEventListener("dragstart", (e) => { const c = e.target.closest?.("[data-drag]"); if (c) { dragId = c.dataset.drag; e.dataTransfer.effectAllowed = "move"; c.classList.add("opacity-60"); } });
document.addEventListener("dragend", (e) => { e.target.closest?.("[data-drag]")?.classList.remove("opacity-60"); document.querySelectorAll("[data-drop]").forEach((x) => x.classList.remove("ring-2", "ring-brand")); });
document.addEventListener("dragover", (e) => { const col = e.target.closest?.("[data-drop]"); if (col && dragId) { e.preventDefault(); document.querySelectorAll("[data-drop]").forEach((x) => x.classList.toggle("ring-2", x === col)); col.classList.add("ring-brand"); } });
document.addEventListener("drop", (e) => { const col = e.target.closest?.("[data-drop]"); if (col && dragId) { e.preventDefault(); const id = dragId; dragId = null; if (st.deal(id).stage !== col.dataset.drop) pipeline.tryMove(id, col.dataset.drop); } });

// Start: the demo, or this person's organization from the server, or a sign-in screen.
const mode = await cloud.boot();
setStaffNav();
if (mode !== "auth") {
  window.addEventListener("hashchange", render);
  st.subscribe(render);
  visits.initDictation();
  const autoN = st.runAutomations();
  render();
  if (autoN) setTimeout(() => toast(`Automations created ${autoN} task${autoN === 1 ? "" : "s"} for today`), 600);
}
