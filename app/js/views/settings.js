// Settings: personal, organization and administration screens (benchmarked on Otto's settings).
// Every write goes through st.mutate, so it lands in the audit log. Org screens are read-only without the permission.
import * as st from "../store.js";
import * as C from "../catalog.js";
import { esc, I, ago, fmtDate, toast } from "../ui.js";
import * as org from "./settings_org.js";

export const sw = (on, attrs = "", label = "") => `<label class="switch"><input type="checkbox" ${on ? "checked" : ""} ${attrs} ${label ? `aria-label="${esc(label)}"` : ""}></label>`;
export const locked = (perm) => `<div class="card-muted mb-4 flex items-center gap-2 text-body">${I("lock", "size-4 text-fg-subtle")}<span>View only. Changing this needs <b class="font-medium">${esc(C.PERM_LABEL[perm] || perm)}</b>${st.can(perm) === "approve" ? ", which your org routes through approval" : ""}.</span></div>`;
export const head = (title, sub) => `<div class="mb-4"><h2 class="t-h4">${esc(title)}</h2>${sub ? `<p class="t-help mt-0.5 text-body">${sub}</p>` : ""}</div>`;
const list = (v) => (Array.isArray(v) ? v.join(", ") : v || "");
const split = (v) => String(v || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const meCtx = () => { const s = st.state(); s.aiContext[s.me] ??= { roleTitle: st.me().title, fn: "", responsibilities: [], priorities: [], tools: [], territory: st.me().region, city: "", region: "", country: "India", competitors: [], keywords: [], excludedCompanies: [], excludedIndustries: [], signals: ["capex", "expansion"], learned: [] }; return s.aiContext[s.me]; };
export const prefsOf = (uid = st.state().me) => { const s = st.state(); s.prefs[uid] ??= { hidden: [], followNav: true, start: "today" }; return s.prefs[uid]; };

// ---------- personal ----------
function profile() {
  const u = st.me();
  const tz = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York"];
  return `${head("Profile", "Your name, how Tayra says it, and how people reach you.")}
  <form class="card max-w-2xl" data-submit="set-profile"><div class="grid gap-3 sm:grid-cols-2">
    <div><label class="label" for="pf-n">Full name</label><input id="pf-n" name="name" class="input" required value="${esc(u.name)}"></div>
    <div><label class="label" for="pf-p">How to say it</label><input id="pf-p" name="pronunciation" class="input" value="${esc(u.pronunciation)}" placeholder="e.g. PREE-ya NAA-ir"></div>
    <div><label class="label" for="pf-t">Title</label><input id="pf-t" name="title" class="input" value="${esc(u.title)}"></div>
    <div><label class="label" for="pf-l">Call language</label><select id="pf-l" name="callLanguage" class="select">${["English", "Hindi", "Kannada", "Tamil", "Marathi", "Telugu"].map((l) => `<option ${u.callLanguage === l ? "selected" : ""}>${l}</option>`).join("")}</select><p class="help">Tayra speaks this from your next call.</p></div>
    <div><label class="label" for="pf-e">Email</label><input id="pf-e" name="email" type="email" class="input" value="${esc(u.email)}" required></div>
    <div><label class="label" for="pf-ph">Mobile</label><input id="pf-ph" name="phone" class="input" value="${esc(u.phone)}" placeholder="+91"></div>
    <div><label class="label" for="pf-tz">Timezone</label><select id="pf-tz" name="timezone" class="select">${tz.map((z) => `<option ${u.timezone === z ? "selected" : ""}>${z}</option>`).join("")}</select></div>
    <div><label class="label">Role</label><p class="input flex items-center bg-surface-muted text-fg-muted">${esc(st.role(u.roleKey)?.name || u.roleKey)}${u.managerId ? ` · reports to ${esc(st.user(u.managerId)?.name)}` : ""}</p></div>
    <div class="sm:col-span-2"><label class="label" for="pf-sig">Email signature</label><textarea id="pf-sig" name="signature" class="textarea min-h-24">${esc(u.signature)}</textarea><p class="help">Added to emails you send or approve from Field CRM.</p></div>
  </div><div class="mt-4 flex justify-end"><button class="btn btn-primary">Save changes</button></div></form>`;
}

function preferences() {
  const p = prefsOf(); const items = [...NAV_ALL()];
  return `${head("Preferences", "What shows in your sidebar and how Tayra behaves on calls.")}
  <div class="grid max-w-3xl gap-4">
  <div class="card"><div class="card-header"><span class="card-title">Main menu</span><span class="t-help">Today and Settings always show</span></div>
    <div class="divide-y divide-line">${items.map(([k, l, ic]) => { const lock = C.NAV_LOCKED.includes(k); return `<div class="flex items-center justify-between gap-3 py-2.5"><span class="flex items-center gap-2 text-body">${I(ic, "size-4 text-fg-subtle")}${esc(l)}</span>
      ${lock ? `<span class="flex items-center gap-1 text-label text-fg-subtle">${I("lock", "size-3")}Locked</span>` : sw(!p.hidden.includes(k), `data-change="pref-nav" data-id="${k}"`, `Show ${l}`)}</div>`; }).join("")}</div></div>
  <div class="card"><div class="card-header"><span class="card-title">Start page</span></div>
    <select class="select max-w-xs" data-change="pref-start" aria-label="Start page">${items.filter(([k]) => !p.hidden.includes(k)).map(([k, l]) => `<option value="${k}" ${p.start === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
  <div class="card"><label class="flex items-start justify-between gap-4"><span><span class="block text-body font-medium">Show pages as we talk</span><span class="t-help">Tayra opens the deal or visit you're discussing. Turn off to stay on your page and just listen.</span></span>${sw(p.followNav, 'data-change="pref-follow"', "Show pages as we talk")}</label></div>
  </div>`;
}

function notifications() {
  const s = st.state(); const mine = s.notifUser[s.me] || {}; const sms = !!s.smsOptIn[s.me];
  const eff = (t, c) => mine[t]?.[c] ?? s.notifOrg[t]?.[c] ?? false;
  return `${head("Notifications and briefing", "Choose what reaches you, where, and when Tayra calls with your morning briefing. Unset rows follow your org's defaults.")}
  <div class="mb-4 flex flex-wrap items-end gap-4">
    <div><label class="label" for="nt-time">Morning briefing time</label><input id="nt-time" type="time" class="input w-36" value="${esc(s.briefTime[s.me] || s.briefTime.org)}" data-change="brief-time"></div>
    <label class="flex items-center gap-2 text-body">${sw(sms, 'data-change="sms-optin"', "Text messages")} Text messages to ${esc(st.me().phone || "your mobile")}</label>
    <button class="btn btn-quiet btn-sm ml-auto" data-action="notif-reset">Reset to org defaults</button></div>
  ${!sms ? '<p class="help mb-2">Turn on text messages to receive SMS. You can reply STOP at any time to opt out.</p>' : ""}
  ${matrix((t, c) => eff(t, c), "notif-user", (t, c) => mine[t]?.[c] !== undefined, sms)}`;
}
export function matrix(get, change, isOverride = () => false, smsOk = true) {
  return `<div class="table-wrap"><table class="table"><thead><tr><th>Notification</th>${C.CHANNELS.map(([, l]) => `<th class="text-center">${l}</th>`).join("")}<th>Timing</th></tr></thead><tbody>
  ${C.NOTIF_TYPES.map(([k, l, d, chans, timing]) => `<tr><td><p class="font-medium text-fg">${esc(l)}</p><p class="text-label text-fg-subtle">${esc(d)}</p></td>
    ${C.CHANNELS.map(([c]) => `<td class="text-center">${chans.includes(c) ? `<span class="inline-flex items-center gap-1">${sw(get(k, c), `data-change="${change}" data-t="${k}" data-c="${c}" ${c === "sms" && !smsOk ? "disabled" : ""}`, `${l} by ${c}`)}${isOverride(k, c) ? '<span class="size-1.5 rounded-pill bg-brand" title="Your setting"></span>' : ""}</span>` : '<span class="text-fg-subtle">—</span>'}</td>`).join("")}
    <td class="text-label text-fg-muted">${timing === "time" ? "Briefing time" : esc(timing)}</td></tr>`).join("")}</tbody></table></div>`;
}

function aiPersonal() {
  const x = meCtx();
  const f = (id, l, v, ph = "", area = false) => `<div><label class="label" for="ai-${id}">${l}</label>${area ? `<textarea id="ai-${id}" name="${id}" class="textarea min-h-20" placeholder="${esc(ph)}">${esc(v)}</textarea>` : `<input id="ai-${id}" name="${id}" class="input" value="${esc(v)}" placeholder="${esc(ph)}">`}</div>`;
  return `${head("AI personalization", "The context Tayra uses for your briefings, drafts and suggestions. Comma-separated lists.")}
  <form class="grid max-w-3xl gap-4" data-submit="set-ai"><div class="card"><p class="card-title mb-3">My context</p><div class="grid gap-3 sm:grid-cols-2">
    ${f("roleTitle", "Role title", x.roleTitle)}${f("fn", "Function", x.fn, "e.g. Field sales")}
    ${f("responsibilities", "Responsibilities", list(x.responsibilities), "Plant visits, demos, quotes")}${f("tools", "Tools you use", list(x.tools), "WhatsApp, Tally")}
    <div class="sm:col-span-2">${f("priorities", "Priorities this quarter (one per line)", (x.priorities || []).join("\n"), "", true)}</div>
    ${f("territory", "Personal territory", x.territory)}${f("city", "City", x.city)}${f("region", "Region or state", x.region)}${f("country", "Country", x.country)}</div></div>
  <div class="card"><p class="card-title mb-1">Morning Espresso</p><p class="t-help mb-3">Signals Tayra looks for in your accounts and territory each morning.</p><div class="grid gap-3 sm:grid-cols-2">
    ${f("competitors", "Competitors", list(x.competitors))}${f("keywords", "Industry keywords", list(x.keywords))}
    ${f("excludedCompanies", "Exclude companies", list(x.excludedCompanies))}${f("excludedIndustries", "Exclude industries", list(x.excludedIndustries))}</div>
    <p class="label mt-4">Signal types</p><div class="flex flex-wrap gap-x-5 gap-y-2">${C.SIGNAL_TYPES.map(([k, l]) => `<label class="flex items-center gap-2 text-body"><input type="checkbox" class="checkbox" name="sig_${k}" ${x.signals.includes(k) ? "checked" : ""}>${l}</label>`).join("")}</div></div>
  <div class="flex justify-end"><button class="btn btn-primary">Save</button></div></form>
  <div class="card mt-4 max-w-3xl"><div class="card-header"><span class="card-title">What Tayra has learned about you</span><span class="t-help">saved from your calls</span></div>
    ${x.learned.length ? `<ul class="divide-y divide-line">${x.learned.map((m) => `<li class="flex items-start justify-between gap-3 py-2"><div><p class="text-body">${esc(m.text)}</p><p class="text-caption text-fg-subtle">${esc(m.from)} · ${ago(m.at)}</p></div><button class="btn btn-quiet btn-sm" data-action="forget" data-id="${m.id}">Forget</button></li>`).join("")}</ul>` : '<p class="t-help">Nothing saved yet.</p>'}
    <form class="mt-3 flex gap-2" data-submit="teach"><input name="text" class="input" placeholder="Tell Tayra something to remember" aria-label="Fact to remember" required><button class="btn btn-secondary">Add</button></form></div>`;
}

function connections() {
  const s = st.state(); const mine = s.connections[s.me] || {};
  return `${head("Connected accounts", "Mail, calendar, files and messaging you connect for yourself. Org-wide integrations are under Organization → Integrations.")}
  <div class="card-muted mb-4 text-label text-fg-muted">${I("alert", "inline size-3.5 -mt-0.5")} In this demo, connecting records the choice but doesn't sign in to the provider. Live data comes through Meerkats.</div>
  <div class="grid max-w-3xl gap-2">${C.PERSONAL_PROVIDERS.map(([k, l, d, ic]) => { const c = mine[k]; return `<div class="card flex items-center gap-3"><span class="grid size-9 shrink-0 place-items-center rounded-btn border border-line bg-surface-muted">${I(ic, "size-4")}</span>
    <div class="min-w-0 flex-1"><p class="text-body font-medium">${esc(l)}</p><p class="t-help">${esc(d)}</p>${c ? `<p class="text-caption text-success-ink">Connected ${ago(c.at)}</p>` : ""}</div>
    <button class="btn ${c ? "btn-secondary" : "btn-primary"} btn-sm" data-action="conn-toggle" data-id="${k}">${c ? "Disconnect" : "Connect"}</button></div>`; }).join("")}</div>`;
}

// ---------- shell ----------
let NAV_ALL = () => [];
export const setNavSource = (fn) => { NAV_ALL = fn; };
const SECTIONS = [
  ["Personal", [["profile", "Profile", "users", profile], ["preferences", "Preferences", "settings", preferences], ["notifications", "Notifications and briefing", "alert", notifications],
    ["ai", "AI personalization", "sparkles", aiPersonal], ["connections", "Connected accounts", "plug", connections]]],
  ["Organization", org.ORG],
  ["Administration", org.ADMIN],
];
export function render(sec = "profile") {
  const vis = SECTIONS.map(([g, items]) => [g, items.filter((x) => !x[4] || st.can(x[4]) !== "deny")]).filter(([, items]) => items.length);
  const all = vis.flatMap(([, items]) => items); const cur = all.find((x) => x[0] === sec) || all[0];
  return `<div class="grid gap-6 lg:grid-cols-[220px_1fr]">
    <nav aria-label="Settings" class="lg:sticky lg:top-0 lg:self-start"><h1 class="t-h3 mb-4">Settings</h1>
      <div class="flex gap-1 overflow-x-auto lg:block lg:space-y-4">${vis.map(([g, items]) => `<div class="flex shrink-0 gap-1 lg:block"><p class="nav-section hidden lg:block">${g}</p>${items.map(([k, l, ic]) => `<a href="#settings-${k}" class="nav-item shrink-0 whitespace-nowrap ${cur[0] === k ? "nav-item-active" : ""}" ${cur[0] === k ? 'aria-current="page"' : ""}>${I(ic)}<span>${esc(l)}</span></a>`).join("")}</div>`).join("")}</div></nav>
    <section class="min-w-0">${cur[3]()}</section></div>`;
}

export const actions = {
  ...org.actions,
  "notif-reset": () => { st.mutate((S) => { delete S.notifUser[S.me]; }, "notifications.reset", "Personal notifications reset to org defaults"); toast("Back to org defaults"); },
  forget: (el) => { const x = meCtx(); const m = x.learned.find((l) => l.id === el.dataset.id); st.mutate(() => { x.learned = x.learned.filter((l) => l.id !== el.dataset.id); }, "ai.memory_forgotten", m?.text); toast("Forgotten"); },
  "conn-toggle": (el) => { const k = el.dataset.id; st.mutate((S) => { S.connections[S.me] ??= {}; if (S.connections[S.me][k]) delete S.connections[S.me][k]; else S.connections[S.me][k] = { at: st.nowIso() }; }, "connection.changed", k); },
};
export const changes = {
  ...org.changes,
  "pref-nav": (v, el) => st.mutate(() => { const p = prefsOf(); p.hidden = el.checked ? p.hidden.filter((k) => k !== el.dataset.id) : [...p.hidden, el.dataset.id]; if (p.hidden.includes(p.start)) p.start = "today"; }, "preferences.menu", `${el.checked ? "Showed" : "Hid"} ${el.dataset.id}`),
  "pref-start": (v) => st.mutate(() => { prefsOf().start = v; }, "preferences.start_page", v),
  "pref-follow": (v, el) => st.mutate(() => { prefsOf().followNav = el.checked; }, "preferences.follow_nav", String(el.checked)),
  "brief-time": (v) => { st.mutate((S) => { S.briefTime[S.me] = v; }, "notifications.brief_time", v); toast(`Briefing at ${v}`); },
  "sms-optin": (v, el) => st.mutate((S) => { S.smsOptIn[S.me] = el.checked; }, el.checked ? "sms.opt_in" : "sms.opt_out", st.me().phone),
  "notif-user": (v, el) => st.mutate((S) => { S.notifUser[S.me] ??= {}; S.notifUser[S.me][el.dataset.t] ??= {}; S.notifUser[S.me][el.dataset.t][el.dataset.c] = el.checked; }, "notifications.personal", `${el.dataset.t} · ${el.dataset.c} ${el.checked ? "on" : "off"}`),
};
export const submits = {
  ...org.submits,
  "set-profile": (f) => { if (st.state().users.some((u) => u.id !== st.state().me && u.email.toLowerCase() === f.email.toLowerCase())) return toast("Another member uses that email", "danger");
    st.mutate(() => Object.assign(st.me(), { name: f.name.trim(), pronunciation: f.pronunciation.trim(), title: f.title.trim(), callLanguage: f.callLanguage, email: f.email.trim(), phone: f.phone.trim(), timezone: f.timezone, signature: f.signature }), "profile.updated", f.name); toast("Profile saved"); },
  "set-ai": (f) => { const x = meCtx(); st.mutate(() => Object.assign(x, { roleTitle: f.roleTitle, fn: f.fn, responsibilities: split(f.responsibilities), tools: split(f.tools), priorities: f.priorities.split("\n").map((l) => l.trim()).filter(Boolean),
    territory: f.territory, city: f.city, region: f.region, country: f.country, competitors: split(f.competitors), keywords: split(f.keywords), excludedCompanies: split(f.excludedCompanies), excludedIndustries: split(f.excludedIndustries),
    signals: C.SIGNAL_TYPES.map(([k]) => k).filter((k) => f[`sig_${k}`] === "on") }), "ai.context_updated", "Personal AI context"); toast("Saved. Tayra uses this from your next briefing."); },
  teach: (f, form) => { const x = meCtx(); st.mutate(() => x.learned.unshift({ id: st.uid("l"), text: f.text.trim(), from: "Added by you", at: st.nowIso() }), "ai.memory_saved", f.text.trim()); form.reset(); toast("Remembered"); },
};
