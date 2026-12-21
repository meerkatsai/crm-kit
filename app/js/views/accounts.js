import * as st from "../store.js";
import { esc, I, inrShort, fmtDate, ago, avatar, statusChip, toast, openModal, modalHead, closeOverlay } from "../ui.js";
import { eventRow } from "./deal.js";
import { newContactFor, customInput, readCustom } from "./contacts.js";

let q = "", cls = "all";
const lastVisit = (a) => st.state().visits.filter((v) => v.accountId === a.id && v.status === "done").map((v) => v.checkOutAt).sort().at(-1);
/** Visit cadence from Settings → Sales setup → Field rules: tier A every 14 days, B 30, C 60 by default. */
export const visitDue = (a) => { const every = st.state().org.visitEvery[a.tier] || 30; const lv = lastVisit(a); return { every, lv, overdue: !lv || Date.now() - Date.parse(lv) > every * 864e5 }; };

export function render() {
  const s = st.state();
  let rows = st.scope(s.accounts);
  if (cls !== "all") rows = rows.filter((a) => a.classification === cls);
  if (q) rows = rows.filter((a) => (a.name + a.industry + a.sites.map((x) => x.city).join(" ")).toLowerCase().includes(q.toLowerCase()));
  return `
  <div class="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h1 class="t-h3">Accounts</h1><p class="t-help mt-1 text-body">Companies, their plants and installed equipment, and the people you sell to.</p></div>
    ${st.allowed("accounts.edit") ? `<button class="btn btn-primary" data-action="acc-new">${I("plus", "size-3.5")}New account</button>` : ""}</div>
  <div class="mb-4 flex flex-wrap items-center gap-2"><div class="input-group h-8 w-72">${I("search", "size-3.5 text-fg-subtle")}<input data-input="acc-q" value="${esc(q)}" placeholder="Search accounts or cities" aria-label="Search accounts"></div>
    <select class="select input-quiet h-8 w-44 text-ui" data-change="acc-cls" aria-label="Classification"><option value="all">All types</option>${s.classifications.map((c) => `<option value="${c}" ${cls === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
  <div class="table-wrap"><table class="table"><thead><tr><th>Account</th><th>Industry</th><th>Tier</th><th>Sites</th><th class="num">People</th><th class="num">Open pipeline</th><th>Last visit</th><th>Owner</th></tr></thead><tbody>
  ${rows.map((a) => { const ds = s.deals.filter((d) => d.accountId === a.id && !["won", "lost"].includes(d.stage)); const v = visitDue(a);
    return `<tr class="cursor-pointer" data-action="open-account" data-id="${a.id}"><td><div class="flex items-center gap-3">${avatar(a.name)}<div><p class="font-medium text-fg">${esc(a.name)}</p><p class="text-label text-fg-subtle">${esc(a.classification)}</p></div></div></td>
      <td>${esc(a.industry)}</td><td><span class="tag">Tier ${esc(a.tier)}</span></td><td>${a.sites.map((x) => esc(x.city)).join(", ")}</td><td class="num">${s.contacts.filter((c) => c.accountId === a.id && !c.archived).length}</td><td class="num font-medium text-fg">${inrShort(ds.reduce((x, d) => x + st.dealValue(d), 0))}</td>
      <td class="${v.overdue ? "text-pending-ink" : ""}" title="Tier ${esc(a.tier)}: visit every ${v.every} days">${v.lv ? ago(v.lv) : "Never"}${v.overdue ? " · due" : ""}</td><td>${avatar(st.user(a.ownerId).name)}</td></tr>`; }).join("")}
  </tbody></table></div>`;
}

export function renderAccount(id) {
  const s = st.state(), a = st.account(id);
  if (!a) return `<div class="empty"><p class="text-body font-medium">Account not found</p></div>`;
  const deals = s.deals.filter((d) => d.accountId === a.id), contacts = s.contacts.filter((c) => c.accountId === a.id && !c.archived);
  const roleOf = (cid) => deals.flatMap((d) => d.stakeholders).find((x) => x.contactId === cid);
  const events = s.events.filter((e) => e.entityId === a.id || deals.some((d) => d.id === e.entityId)).sort((x, y) => y.occurred_at.localeCompare(x.occurred_at)).slice(0, 12);
  const edit = st.allowed("accounts.edit"); const v = visitDue(a); const cfs = fieldsFor(a);
  return `
  <div class="breadcrumb mb-3"><a href="#accounts">Accounts</a>${I("chevron", "size-3.5")}<span>${esc(a.name)}</span></div>
  <div class="mb-5 flex flex-wrap items-center justify-between gap-3"><div class="flex items-center gap-3">${avatar(a.name, "avatar-lg")}<div><h1 class="t-h3">${esc(a.name)}</h1><p class="t-help text-body">${esc(a.industry)} · Tier ${esc(a.tier)} · ${esc(a.classification)}${a.domain ? ` · ${esc(a.domain)}` : ""} · owned by ${esc(st.user(a.ownerId).name)}</p></div></div>
    ${edit ? `<button class="btn btn-secondary btn-sm" data-action="acc-edit" data-id="${a.id}">Edit</button>` : ""}</div>
  <div class="grid gap-4 xl:grid-cols-[1fr_360px]"><div class="space-y-4">
    <div class="card"><div class="card-header"><span class="card-title">Deals</span><span class="count">${deals.length}</span></div>
      ${deals.length ? `<ul class="divide-y divide-line">${deals.map((d) => { const h = st.health(d); return `<li class="py-2"><a href="#deal-${d.id}" class="flex items-center justify-between gap-3 hover:underline"><span class="text-body font-medium">${esc(d.name.split(": ")[1] || d.name)}</span><span class="flex items-center gap-2"><span class="tag">${esc(st.stage(d.stage).name)}</span>${statusChip(h.tone, String(h.score))}<span class="w-20 text-right text-body tabular-nums">${inrShort(st.dealValue(d))}</span></span></a></li>`; }).join("")}</ul>` : '<p class="t-help">No deals yet.</p>'}</div>
    <div class="card"><div class="card-header"><span class="card-title">People</span><span class="count">${contacts.length}</span>${st.allowed("contacts.edit") ? `<button class="btn btn-quiet btn-sm ml-auto" data-action="acc-add-contact" data-id="${a.id}">${I("plus", "size-3.5")}Add person</button>` : ""}</div>
      ${contacts.length ? `<div class="overflow-x-auto"><table class="table"><tbody>${contacts.map((c) => { const r = roleOf(c.id); return `<tr class="cursor-pointer" data-action="open-contact" data-id="${c.id}"><td><div class="flex items-center gap-2">${avatar(c.name)}<div><p class="font-medium text-fg">${esc(c.name)}</p><p class="text-label text-fg-subtle">${esc(c.title)}</p></div></div></td><td>${r ? `<span class="tag">${esc(st.ROLE_LABEL[r.role])}</span>` : ""}</td><td class="text-fg-muted">${esc(c.phone)}</td><td class="text-fg-muted">${c.lastContactedAt ? ago(c.lastContactedAt) : "Never contacted"}</td></tr>`; }).join("")}</tbody></table></div>` : '<p class="t-help">No people yet.</p>'}</div>
    <div class="card"><div class="card-header"><span class="card-title">Recent activity</span></div><div class="timeline">${events.map(eventRow).join("") || '<p class="t-help">No activity yet.</p>'}</div></div>
  </div><div class="space-y-4">
    <div class="card"><div class="card-header"><span class="card-title">Visit cadence</span></div>
      <p class="text-body">Tier ${esc(a.tier)}: every ${v.every} days. ${v.lv ? `Last visit ${ago(v.lv)}.` : "Never visited."}</p>${v.overdue ? `<p class="mt-1 text-label text-pending-ink">A visit is due.</p>` : ""}</div>
    <div class="card"><div class="card-header"><span class="card-title">Sites</span>${edit ? `<button class="btn btn-quiet btn-sm ml-auto" data-action="acc-add-site" data-id="${a.id}">${I("plus", "size-3.5")}Add</button>` : ""}</div><ul class="space-y-2">${a.sites.map((x) => `<li class="flex items-start gap-2">${I("pin", "size-4 mt-0.5 text-fg-subtle")}<div><p class="text-body font-medium">${esc(x.name)}</p><p class="text-label text-fg-subtle">${esc(x.city)} · ${(+x.lat).toFixed(2)}, ${(+x.lng).toFixed(2)}</p></div></li>`).join("")}</ul></div>
    <div class="card"><div class="card-header"><span class="card-title">Installed base</span>${edit ? `<button class="btn btn-quiet btn-sm ml-auto" data-action="acc-add-asset" data-id="${a.id}">${I("plus", "size-3.5")}Add</button>` : '<span class="t-help">equipment on their floor</span>'}</div>
      ${a.assets.length ? `<ul class="space-y-3">${a.assets.map((x) => `<li><p class="text-body font-medium">${esc(x.model)}${x.competitor ? ' <span class="tag">Competitor</span>' : ""}</p><p class="text-label text-fg-muted">Installed ${esc(x.installed)} · ${esc(x.condition)}</p><p class="text-label text-fg-2">Plan: ${esc(x.plan)}</p></li>`).join("")}</ul>` : '<p class="t-help">No equipment recorded.</p>'}</div>
    ${cfs.length ? `<div class="card"><div class="card-header"><span class="card-title">More details</span></div><div class="divide-y divide-line">${cfs.map((f) => `<div class="flex justify-between gap-3 py-2"><span class="text-label text-fg-muted">${esc(f.label)}</span><span class="text-body">${esc(a.custom[f.key] ?? "—")}</span></div>`).join("")}</div></div>` : ""}
  </div></div>`;
}

/** Account fields: shared ones, plus those for the account's type (Doctor, Chemist…) once it has one. */
function fieldsFor(a) {
  const type = a?.custom?.account_type;
  return st.state().customFields.filter((f) => f.object === "account" && (!f.accountTypes?.length || !type || f.accountTypes.includes(type)));
}

function accountForm(a) {
  const s = st.state(); const cfs = fieldsFor(a);
  openModal(`${modalHead(a ? `Edit ${a.name}` : "New account")}<form data-submit="acc-save" data-id="${a?.id || ""}"><div class="modal-body grid gap-3 sm:grid-cols-2">
    <div class="sm:col-span-2"><label class="label" for="ac-name">Company name</label><input id="ac-name" name="name" class="input" required value="${esc(a?.name || "")}"></div>
    <div><label class="label" for="ac-ind">Industry (sector)</label><input id="ac-ind" name="industry" class="input" list="sector-list" value="${esc(a?.industry || "")}"><datalist id="sector-list">${s.sectors.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></div>
    <div><label class="label" for="ac-cls">Relationship</label><select id="ac-cls" name="classification" class="select">${s.classifications.map((c) => `<option ${(a?.classification || "prospect") === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
    <div><label class="label" for="ac-tier">Tier</label><select id="ac-tier" name="tier" class="select">${["A", "B", "C"].map((t) => `<option ${(a?.tier || "C") === t ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    <div><label class="label" for="ac-own">Owner</label><select id="ac-own" name="ownerId" class="select">${s.users.filter((u) => u.status === "active").map((u) => `<option value="${u.id}" ${(a?.ownerId || s.me) === u.id ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></div>
    <div><label class="label" for="ac-dom">Website domain</label><input id="ac-dom" name="domain" class="input" value="${esc(a?.domain || "")}" placeholder="example.com"></div>
    ${a ? "" : `<div><label class="label" for="ac-site">First site</label><input id="ac-site" name="siteName" class="input" placeholder="e.g. Hosur plant" required></div>
    <div><label class="label" for="ac-city">City</label><input id="ac-city" name="city" class="input" required></div>
    <div><label class="label" for="ac-lat">Latitude</label><input id="ac-lat" name="lat" type="number" step="any" class="input" placeholder="12.97"></div>
    <div><label class="label" for="ac-lng">Longitude</label><input id="ac-lng" name="lng" type="number" step="any" class="input" placeholder="77.59"></div>`}
    ${cfs.map((f) => `<div><label class="label" for="cf-${f.key}">${esc(f.label)}${f.required ? " *" : ""}</label>${customInput(f, a?.custom?.[f.key])}</div>`).join("")}
  </div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">${a ? "Save" : "Create account"}</button></div></form>`, { wide: true });
}

export const actions = {
  "open-account": (el) => { location.hash = `account-${el.dataset.id}`; },
  "acc-new": () => accountForm(null),
  "acc-edit": (el) => accountForm(st.account(el.dataset.id)),
  "acc-add-contact": (el) => newContactFor(el.dataset.id),
  "acc-add-site": (el) => openModal(`${modalHead("Add a site", "A plant, branch or warehouse a rep visits")}<form data-submit="acc-site" data-id="${el.dataset.id}"><div class="modal-body grid gap-3 sm:grid-cols-2">
    <div class="sm:col-span-2"><label class="label" for="si-n">Site name</label><input id="si-n" name="name" class="input" required></div><div><label class="label" for="si-c">City</label><input id="si-c" name="city" class="input" required></div><div></div>
    <div><label class="label" for="si-la">Latitude</label><input id="si-la" name="lat" type="number" step="any" class="input"></div><div><label class="label" for="si-lo">Longitude</label><input id="si-lo" name="lng" type="number" step="any" class="input"></div>
    <p class="help sm:col-span-2">Check-ins further than ${st.state().org.geofenceM} m from these coordinates are flagged.</p></div>
    <div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">Add site</button></div></form>`),
  "acc-add-asset": (el) => openModal(`${modalHead("Add installed equipment", "What runs on their floor today, ours or a competitor's")}<form data-submit="acc-asset" data-id="${el.dataset.id}"><div class="modal-body grid gap-3 sm:grid-cols-2">
    <div class="sm:col-span-2"><label class="label" for="as-m">Make and model</label><input id="as-m" name="model" class="input" required></div>
    <div><label class="label" for="as-i">Installed (year)</label><input id="as-i" name="installed" class="input" placeholder="2015"></div>
    <div><label class="label" for="as-c">Condition</label><input id="as-c" name="condition" class="input" placeholder="e.g. Spares obsolete"></div>
    <div class="sm:col-span-2"><label class="label" for="as-p">Their stated plan</label><input id="as-p" name="plan" class="input" placeholder="e.g. Replace in FY27"></div>
    <label class="flex items-center gap-2 text-body sm:col-span-2"><input type="checkbox" class="checkbox" name="competitor"> A competitor's equipment</label></div>
    <div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">Add</button></div></form>`),
};
export const inputs = { "acc-q": (v) => { q = v; } };
export const changes = { "acc-cls": (v) => { cls = v; } };
export const submits = {
  "acc-save": (f, form) => {
    const id = form.dataset.id; const s = st.state();
    if (!id && s.accounts.some((a) => a.name.toLowerCase() === f.name.trim().toLowerCase())) return toast("An account with that name already exists", "danger");
    const data = { name: f.name.trim(), industry: f.industry.trim(), classification: f.classification, tier: f.tier, ownerId: f.ownerId, domain: f.domain.trim(), custom: readCustom(f, "account") };
    closeOverlay();
    if (id) { st.updateAccount(id, data, `Account details updated`); if (data.industry && !s.sectors.includes(data.industry)) st.mutate((S) => S.sectors.push(data.industry)); toast("Saved"); }
    else { const a = st.createAccount({ ...data, siteName: f.siteName, city: f.city, lat: f.lat, lng: f.lng }); toast(`${a.name} created`); location.hash = `account-${a.id}`; }
  },
  "acc-site": (f, form) => { st.addSite(form.dataset.id, f); closeOverlay(); toast("Site added"); },
  "acc-asset": (f, form) => { st.addAsset(form.dataset.id, { ...f, competitor: f.competitor === "on" }); closeOverlay(); toast("Added to the installed base"); },
};
