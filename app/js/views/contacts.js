// Contacts: the people you sell to, across accounts and deals.
import * as st from "../store.js";
import { esc, I, ago, fmtDate, avatar, statusChip, toast, openModal, modalHead, closeOverlay } from "../ui.js";
import { eventRow } from "./deal.js";

let q = "", acct = "all", view = "all", roleF = "all";
const CH = { phone: ["phone", "Phone"], email: ["mail", "Email"], whatsapp: ["send", "WhatsApp"], in_person: ["pin", "In person"], linkedin: ["users", "LinkedIn"] };
const SEN = { senior: "Senior leader", manager: "Manager", individual: "Individual contributor" };

const rolesOf = (cid) => st.state().deals.flatMap((d) => d.stakeholders.filter((k) => k.contactId === cid).map((k) => ({ ...k, deal: d })));
const daysAgo = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 864e5 : Infinity);
export const customInput = (f, val) => {
  const id = `cf-${f.key}`, name = `cf_${f.key}`, req = f.required ? "required" : "";
  if (f.type === "select") return `<select id="${id}" name="${name}" class="select" ${req}><option value="">—</option>${f.options.map((o) => `<option ${val === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
  if (f.type === "boolean") return `<label class="switch"><input id="${id}" type="checkbox" name="${name}" ${val ? "checked" : ""}></label>`;
  return `<input id="${id}" name="${name}" class="input" type="${f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}" value="${esc(val ?? "")}" ${req}>`;
};
export const readCustom = (f, object) => Object.fromEntries(st.state().customFields.filter((x) => x.object === object).map((x) => [x.key, x.type === "boolean" ? f[`cf_${x.key}`] === "on" : x.type === "number" ? (f[`cf_${x.key}`] === "" ? null : +f[`cf_${x.key}`]) : f[`cf_${x.key}`] || ""]));

function rows() {
  const s = st.state();
  const visibleAccts = new Set(st.scope(s.accounts).map((a) => a.id));
  let r = s.contacts.filter((c) => visibleAccts.has(c.accountId) || c.ownerId === s.me || st.allowed("data.view_all"));
  r = r.filter((c) => (view === "archived" ? c.archived : !c.archived));
  if (view === "deal") r = r.filter((c) => rolesOf(c.id).length);
  if (view === "cold") r = r.filter((c) => !c.dnc && daysAgo(c.lastContactedAt) > 30);
  if (view === "dnc") r = r.filter((c) => c.dnc);
  if (acct !== "all") r = r.filter((c) => c.accountId === acct);
  if (roleF !== "all") r = r.filter((c) => rolesOf(c.id).some((k) => k.role === roleF));
  if (q) { const t = q.toLowerCase(); r = r.filter((c) => [c.name, c.title, c.email, c.phone, st.account(c.accountId)?.name].join(" ").toLowerCase().includes(t)); }
  return r.sort((a, b) => (b.lastContactedAt || "").localeCompare(a.lastContactedAt || "") || a.name.localeCompare(b.name));
}

export function render() {
  const s = st.state(); const list = rows();
  const exp = s.exports.filter((x) => x.by === s.me);
  const pendingExport = s.approvals.some((a) => a.type === "export" && a.status === "pending" && a.payload.by === s.me);
  const chip = (k, l) => `<button class="segment ${view === k ? "segment-active" : ""}" data-action="ct-view" data-id="${k}">${l}</button>`;
  const eff = st.can("contacts.export");
  return `
  <div class="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h1 class="t-h3">Contacts</h1><p class="t-help mt-1 text-body">Everyone you sell to, the deals they sit on and when you last spoke.</p></div>
    <div class="flex gap-2">${eff !== "deny" ? `<button class="btn btn-secondary" data-action="ct-export" ${pendingExport ? "disabled" : ""}>${I("file", "size-3.5")}${pendingExport ? "Export waiting for approval" : eff === "approve" ? "Request export" : "Export CSV"}</button>` : ""}
      ${st.allowed("contacts.edit") ? `<button class="btn btn-primary" data-action="ct-new">${I("plus", "size-3.5")}New contact</button>` : ""}</div></div>
  ${exp.length ? `<div class="card-muted mb-4 flex flex-wrap items-center gap-3">${I("check", "size-4 text-success")}<p class="flex-1 text-body">Your export of ${exp[0].ids.length} contacts (${esc(exp[0].label)}) was approved by ${esc(st.user(exp[0].approvedBy)?.name || "a manager")}.</p><button class="btn btn-secondary btn-sm" data-action="ct-download" data-id="${exp[0].id}">Download CSV</button></div>` : ""}
  <div class="mb-4 flex flex-wrap items-center gap-2">
    <div class="input-group h-8 w-64">${I("search", "size-3.5 text-fg-subtle")}<input data-input="ct-q" value="${esc(q)}" placeholder="Search name, title, email or account" aria-label="Search contacts"></div>
    <select class="select input-quiet h-8 w-48 text-ui" data-change="ct-acct" aria-label="Account"><option value="all">All accounts</option>${st.scope(s.accounts).map((a) => `<option value="${a.id}" ${acct === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>
    <select class="select input-quiet h-8 w-44 text-ui" data-change="ct-role" aria-label="Deal role"><option value="all">Any deal role</option>${Object.entries(st.ROLE_LABEL).map(([k, l]) => `<option value="${k}" ${roleF === k ? "selected" : ""}>${l}</option>`).join("")}</select>
    <div class="segmented">${chip("all", "All")}${chip("deal", "On a deal")}${chip("cold", "Not contacted 30d")}${chip("dnc", "Do not contact")}${chip("archived", "Archived")}</div></div>
  ${list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Person</th><th>Account</th><th>Deal roles</th><th>Prefers</th><th>Last contacted</th><th>Owner</th></tr></thead><tbody>
  ${list.map((c) => { const rs = rolesOf(c.id); const a = st.account(c.accountId); const cold = !c.dnc && daysAgo(c.lastContactedAt) > 30; return `<tr class="cursor-pointer" data-action="open-contact" data-id="${c.id}" tabindex="0">
    <td><div class="flex items-center gap-3">${avatar(c.name)}<div class="min-w-0"><p class="truncate font-medium text-fg">${esc(c.name)}${c.dnc ? ` <span class="status status-danger ml-1">Do not contact</span>` : ""}</p><p class="truncate text-label text-fg-subtle">${esc(c.title || "—")}</p></div></div></td>
    <td><a class="link" href="#account-${a?.id}">${esc(a?.name || "—")}</a></td>
    <td><div class="flex flex-wrap gap-1">${[...new Set(rs.map((k) => k.role))].map((r) => { const ds = rs.filter((k) => k.role === r); return `<span class="tag" title="${esc(ds.map((k) => k.deal.name).join(", "))}">${esc(st.ROLE_LABEL[r] || r)}${ds.length > 1 ? ` ×${ds.length}` : ""}</span>`; }).join("") || '<span class="text-fg-subtle">—</span>'}</div></td>
    <td><span class="inline-flex items-center gap-1.5 text-fg-muted">${I(CH[c.preferred]?.[0] || "phone", "size-3.5")}${CH[c.preferred]?.[1] || c.preferred}</span></td>
    <td class="${cold ? "text-pending-ink" : "text-fg-muted"}">${c.lastContactedAt ? ago(c.lastContactedAt) : "Never"}</td>
    <td>${avatar(st.user(c.ownerId)?.name || "?")}</td></tr>`; }).join("")}
  </tbody></table></div><p class="mt-2 text-caption text-fg-subtle">${list.length} contact${list.length === 1 ? "" : "s"}</p>`
  : `<div class="empty"><p class="text-body font-medium">No contacts match</p><p class="t-help">Clear the filters or add someone new.</p></div>`}`;
}

export function renderContact(id) {
  const s = st.state(), c = st.contact(id);
  if (!c) return `<div class="empty"><p class="text-body font-medium">Contact not found</p><a class="link" href="#contacts">Back to contacts</a></div>`;
  const a = st.account(c.accountId), rs = rolesOf(c.id);
  const events = s.events.filter((e) => e.entityId === c.id || e.metadata?.contactId === c.id || (e.entityId === c.accountId && e.summary.includes(c.name))).slice(0, 20);
  const cfs = s.customFields.filter((f) => f.object === "contact");
  const edit = st.allowed("contacts.edit");
  const row = (l, v) => `<div class="flex justify-between gap-3 py-2"><span class="text-label text-fg-muted">${l}</span><span class="text-right text-body">${v || '<span class="text-fg-subtle">—</span>'}</span></div>`;
  const btn = (act, ic, l, dis) => `<button class="btn btn-secondary btn-sm" data-action="${act}" data-id="${c.id}" ${dis ? `disabled title="Marked do not contact"` : ""}>${I(ic, "size-3.5")}${l}</button>`;
  return `
  <div class="breadcrumb mb-3"><a href="#contacts">Contacts</a>${I("chevron", "size-3.5")}<span>${esc(c.name)}</span></div>
  <div class="mb-5 flex flex-wrap items-start justify-between gap-4"><div class="flex items-center gap-3">${avatar(c.name, "avatar-lg")}<div>
      <h1 class="t-h3">${esc(c.name)}</h1><p class="t-help text-body">${esc(c.title || "No title")} · <a class="link" href="#account-${a.id}">${esc(a.name)}</a></p>
      <div class="mt-1.5 flex flex-wrap gap-1.5"><span class="tag">${esc(SEN[c.seniority] || c.seniority)}</span>${c.dnc ? statusChip("danger", "Do not contact") : ""}${c.archived ? statusChip("neutral", "Archived") : ""}</div></div></div>
    <div class="flex flex-wrap gap-2">${btn("ct-touch-call", "phone", "Log call")}${btn("ct-touch-wa", "send", "WhatsApp", c.dnc)}${btn("ct-email", "mail", "Email", c.dnc || !c.email)}${btn("ct-touch-meet", "users", "Log meeting")}
      ${edit ? `<button class="btn btn-secondary btn-sm" data-action="ct-edit" data-id="${c.id}">Edit</button>` : ""}</div></div>
  <div class="grid gap-4 xl:grid-cols-[1fr_340px]"><div class="space-y-4">
    <div class="card"><div class="card-header"><span class="card-title">Deals</span><span class="count">${rs.length}</span>${edit ? `<button class="btn btn-quiet btn-sm ml-auto" data-action="ct-add-deal" data-id="${c.id}">${I("plus", "size-3.5")}Add to a deal</button>` : ""}</div>
      ${rs.length ? `<div class="overflow-x-auto"><table class="table"><thead><tr><th>Deal</th><th>Role</th><th>Influence</th><th>Sentiment</th><th>Met</th><th>Last touch</th></tr></thead><tbody>${rs.map((k) => `<tr>
        <td><a class="link font-medium" href="#deal-${k.deal.id}">${esc(k.deal.name.split(": ")[1] || k.deal.name)}</a><p class="text-label text-fg-subtle">${esc(st.stage(k.deal.stage).name)}</p></td>
        <td><span class="tag">${esc(st.ROLE_LABEL[k.role] || k.role)}</span></td><td>${esc(k.influence)}</td><td>${esc(k.sentiment)}</td><td>${k.met ? statusChip("success", "Met") : statusChip("neutral", "Not yet")}</td>
        <td class="text-fg-muted">${k.lastTouch ? ago(k.lastTouch) : "Never"}</td></tr>`).join("")}</tbody></table></div>`
      : '<p class="t-help">Not on any deal yet. Add them to a buying committee so coverage and health count them.</p>'}</div>
    <div class="card"><div class="card-header"><span class="card-title">Timeline</span></div><div class="timeline">${events.map(eventRow).join("") || '<p class="t-help">No activity with this person yet.</p>'}</div></div>
  </div><div class="space-y-4">
    <div class="card"><div class="card-header"><span class="card-title">Details</span></div><div class="divide-y divide-line">
      ${row("Email", c.email ? `<a class="link" href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : "")}${row("Phone", esc(c.phone))}${row("WhatsApp", esc(c.whatsapp))}
      ${row("LinkedIn", c.linkedin ? `<a class="link" href="${esc(c.linkedin)}" target="_blank" rel="noopener">Profile</a>` : "")}${row("Department", esc(c.department))}
      ${row("Prefers", esc(CH[c.preferred]?.[1] || c.preferred))}${row("Owner", esc(st.user(c.ownerId)?.name))}${row("Last contacted", c.lastContactedAt ? ago(c.lastContactedAt) : "Never")}${row("Added", fmtDate(c.createdAt))}
      ${cfs.map((f) => row(esc(f.label), esc(f.type === "boolean" ? (c.custom[f.key] ? "Yes" : "No") : c.custom[f.key]))).join("")}</div></div>
    <div class="card"><div class="card-header"><span class="card-title">Consent and contact rules</span></div>
      <label class="flex items-center justify-between gap-3 py-1.5 text-body">Do not contact<span class="switch"><input type="checkbox" ${c.dnc ? "checked" : ""} ${edit ? "" : "disabled"} data-change="ct-dnc" data-id="${c.id}" aria-label="Do not contact"></span></label>
      ${["email", "whatsapp"].map((ch) => `<div class="flex items-center justify-between gap-3 py-1.5"><span class="text-body">${ch === "email" ? "Email" : "WhatsApp"} consent</span>
        <select class="select input-quiet h-8 w-32 text-ui" data-change="ct-consent" data-id="${c.id}" data-ch="${ch}" ${edit ? "" : "disabled"} aria-label="${ch} consent">${["granted", "unknown", "withdrawn"].map((v) => `<option ${c.consent[ch] === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>`).join("")}
      <p class="help mt-1">Withdrawn consent or do-not-contact blocks drafts and sends to this person, including AI drafts.</p></div>
    ${st.allowed("contacts.archive") ? `<button class="btn btn-quiet btn-sm w-full" data-action="ct-archive" data-id="${c.id}">${c.archived ? "Restore contact" : "Archive contact"}</button>` : ""}
  </div></div>`;
}

export const newContactFor = (accountId) => contactForm(null, accountId);
function contactForm(c, presetAcct) {
  const s = st.state(); const accts = st.scope(s.accounts); const cfs = s.customFields.filter((f) => f.object === "contact");
  openModal(`${modalHead(c ? `Edit ${c.name}` : "New contact", c ? "" : "Someone you sell to. They can then join a deal's buying committee.")}
  <form data-submit="ct-save" data-id="${c?.id || ""}"><div class="modal-body grid gap-3 sm:grid-cols-2">
    <div class="sm:col-span-2"><label class="label" for="ct-name">Full name</label><input id="ct-name" name="name" class="input" required value="${esc(c?.name || "")}"></div>
    <div><label class="label" for="ct-acc">Account</label><select id="ct-acc" name="accountId" class="select" required>${accts.map((a) => `<option value="${a.id}" ${(c?.accountId || presetAcct || (acct !== "all" ? acct : "")) === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></div>
    <div><label class="label" for="ct-title">Title</label><input id="ct-title" name="title" class="input" value="${esc(c?.title || "")}" placeholder="e.g. Plant Head"></div>
    <div><label class="label" for="ct-email">Email</label><input id="ct-email" name="email" type="email" class="input" value="${esc(c?.email || "")}"></div>
    <div><label class="label" for="ct-phone">Phone</label><input id="ct-phone" name="phone" class="input" value="${esc(c?.phone || "")}" placeholder="+91"></div>
    <div><label class="label" for="ct-wa">WhatsApp</label><input id="ct-wa" name="whatsapp" class="input" value="${esc(c?.whatsapp || "")}" placeholder="Same as phone if blank"></div>
    <div><label class="label" for="ct-dept">Department</label><input id="ct-dept" name="department" class="input" value="${esc(c?.department || "")}"></div>
    <div><label class="label" for="ct-sen">Seniority</label><select id="ct-sen" name="seniority" class="select">${Object.entries(SEN).map(([k, l]) => `<option value="${k}" ${c?.seniority === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div><label class="label" for="ct-pref">Prefers</label><select id="ct-pref" name="preferred" class="select">${Object.entries(CH).map(([k, [, l]]) => `<option value="${k}" ${c?.preferred === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="sm:col-span-2"><label class="label" for="ct-li">LinkedIn URL</label><input id="ct-li" name="linkedin" type="url" class="input" value="${esc(c?.linkedin || "")}"></div>
    ${cfs.map((f) => `<div><label class="label" for="cf-${f.key}">${esc(f.label)}${f.required ? " *" : ""}</label>${customInput(f, c?.custom?.[f.key])}</div>`).join("")}
    <p class="help sm:col-span-2">Give at least one way to reach them: email, phone or WhatsApp.</p>
  </div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">${c ? "Save" : "Add contact"}</button></div></form>`, { wide: true });
}

function touchModal(id, channel) {
  const c = st.contact(id); const deals = rolesOf(id).map((k) => k.deal).concat(st.state().deals.filter((d) => d.accountId === c.accountId)).filter((d, i, arr) => arr.indexOf(d) === i && !["won", "lost"].includes(d.stage));
  const L = { call: "Log a call", whatsapp: "Log a WhatsApp message", meeting: "Log a meeting" }[channel];
  openModal(`${modalHead(L, c.name)}<form data-submit="ct-touch" data-id="${id}" data-ch="${channel}"><div class="modal-body space-y-3">
    <div><label class="label" for="tc-deal">About which deal</label><select id="tc-deal" name="dealId" class="select"><option value="">No deal</option>${deals.map((d, i) => `<option value="${d.id}" ${i === 0 ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>
    <div><label class="label" for="tc-sum">What happened</label><textarea id="tc-sum" name="summary" class="textarea min-h-20" placeholder="One or two lines"></textarea></div>
  </div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">Log it</button></div></form>`);
}

function emailModal(id) {
  const c = st.contact(id), u = st.me(), eff = st.can("email.send");
  const deals = rolesOf(id).map((k) => k.deal).filter((d) => !["won", "lost"].includes(d.stage));
  openModal(`${modalHead(`Email ${c.name}`, eff === "approve" ? "Your org sends outbound email through Human Command first." : "")}<form data-submit="ct-email" data-id="${id}"><div class="modal-body space-y-3">
    <p class="text-label text-fg-muted">To ${esc(c.email)}</p>
    <div><label class="label" for="em-deal">Deal</label><select id="em-deal" name="dealId" class="select"><option value="">No deal</option>${deals.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join("")}</select></div>
    <div><label class="label" for="em-sub">Subject</label><input id="em-sub" name="subject" class="input" required></div>
    <div><label class="label" for="em-body">Message</label><textarea id="em-body" name="body" class="textarea min-h-40" required>Hi ${esc(c.name.split(" ")[0])},\n\n\n\n${esc(u.signature)}</textarea></div>
  </div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button>
    ${eff === "deny" ? '<p class="t-help">Your role can\'t send email.</p>' : `<button class="btn btn-primary">${eff === "approve" ? "Send for approval" : "Send"}</button>`}</div></form>`, { wide: true });
}

function csv(ids) {
  const s = st.state(); const cfs = s.customFields.filter((f) => f.object === "contact");
  const head = ["Name", "Title", "Account", "Email", "Phone", "WhatsApp", "Prefers", "Deal roles", "Last contacted", "Owner", ...cfs.map((f) => f.label)];
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = ids.map(st.contact).filter(Boolean).map((c) => [c.name, c.title, st.account(c.accountId)?.name, c.email, c.phone, c.whatsapp, c.preferred,
    rolesOf(c.id).map((k) => st.ROLE_LABEL[k.role]).join("; "), c.lastContactedAt?.slice(0, 10) || "", st.user(c.ownerId)?.name, ...cfs.map((f) => c.custom[f.key])].map(cell).join(","));
  return [head.map(cell).join(","), ...lines].join("\n");
}
function download(name, text) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

const label = () => [view !== "all" ? { deal: "on a deal", cold: "not contacted 30d", dnc: "do not contact", archived: "archived" }[view] : "all", acct !== "all" ? st.account(acct)?.name : "", q ? `"${q}"` : ""].filter(Boolean).join(", ");
export const actions = {
  "open-contact": (el) => { location.hash = `contact-${el.dataset.id}`; },
  "ct-view": (el) => { view = el.dataset.id; return true; },
  "ct-new": () => contactForm(null),
  "ct-edit": (el) => contactForm(st.contact(el.dataset.id)),
  "ct-touch-call": (el) => touchModal(el.dataset.id, "call"),
  "ct-touch-wa": (el) => touchModal(el.dataset.id, "whatsapp"),
  "ct-touch-meet": (el) => touchModal(el.dataset.id, "meeting"),
  "ct-email": (el) => emailModal(el.dataset.id),
  "ct-archive": (el) => { const c = st.contact(el.dataset.id); st.updateContact(c.id, { archived: !c.archived }, c.archived ? `Restored ${c.name}` : `Archived ${c.name}`); toast(c.archived ? "Archived" : "Restored"); },
  "ct-add-deal": (el) => {
    const c = st.contact(el.dataset.id); const deals = st.scope(st.state().deals).filter((d) => !["won", "lost"].includes(d.stage) && !d.stakeholders.some((k) => k.contactId === c.id))
      .sort((a, b) => (b.accountId === c.accountId) - (a.accountId === c.accountId));
    openModal(`${modalHead(`Add ${c.name} to a deal`)}<form data-submit="ct-add-deal" data-id="${c.id}"><div class="modal-body space-y-3">
      <div><label class="label" for="ad-deal">Deal</label><select id="ad-deal" name="dealId" class="select" required>${deals.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join("")}</select></div>
      <div><label class="label" for="ad-role">Role on the buying committee</label><select id="ad-role" name="role" class="select">${Object.entries(st.ROLE_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
    </div><div class="modal-foot"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary" ${deals.length ? "" : "disabled"}>Add</button></div></form>`);
  },
  "ct-export": () => {
    const ids = rows().map((c) => c.id); if (!ids.length) return toast("Nothing to export", "danger");
    const eff = st.requestExport(ids, label());
    if (eff === "allow") { download(`contacts-${st.today()}.csv`, csv(ids)); toast(`Exported ${ids.length} contacts`); }
    else if (eff === "approve") toast("Export sent to Human Command for approval");
    else toast("Your role can't export contacts", "danger");
  },
  "ct-download": (el) => { const x = st.state().exports.find((e) => e.id === el.dataset.id); download(`contacts-${x.approvedAt.slice(0, 10)}.csv`, csv(x.ids)); st.mutate((S) => { S.exports = S.exports.filter((e) => e.id !== x.id); }, "contacts.exported", `${x.ids.length} contacts (${x.label})`); },
};
export const inputs = { "ct-q": (v) => { q = v; } };
export const changes = {
  "ct-acct": (v) => { acct = v; }, "ct-role": (v) => { roleF = v; },
  "ct-dnc": (v, el) => { const c = st.contact(el.dataset.id); st.updateContact(c.id, { dnc: el.checked }, el.checked ? `${c.name} marked do not contact` : `${c.name} can be contacted again`); },
  "ct-consent": (v, el) => { const c = st.contact(el.dataset.id); st.updateContact(c.id, { consent: { ...c.consent, [el.dataset.ch]: v } }, `${c.name}: ${el.dataset.ch} consent ${v}`); },
};
export const submits = {
  "ct-save": (f, form) => {
    if (!f.email && !f.phone && !f.whatsapp) return toast("Add an email, phone or WhatsApp number", "danger");
    const s = st.state(); const id = form.dataset.id;
    if (f.email && s.contacts.some((x) => x.id !== id && !x.archived && x.email.toLowerCase() === f.email.toLowerCase())) return toast("Another contact already uses that email", "danger");
    const data = { name: f.name.trim(), accountId: f.accountId, title: f.title.trim(), email: f.email.trim(), phone: f.phone.trim(), whatsapp: f.whatsapp.trim() || f.phone.trim(),
      department: f.department.trim(), seniority: f.seniority, preferred: f.preferred, linkedin: f.linkedin.trim(), custom: readCustom(f, "contact") };
    closeOverlay();
    if (id) { st.updateContact(id, data, `Details updated for ${data.name}`); toast("Saved"); }
    else { const c = st.createContact(data); toast(`${c.name} added`); location.hash = `contact-${c.id}`; }
  },
  "ct-touch": (f, form) => { st.touchContact(form.dataset.id, form.dataset.ch, f.summary.trim(), f.dealId || null); closeOverlay(); toast("Logged"); },
  "ct-add-deal": (f, form) => { st.setStakeholder(f.dealId, form.dataset.id, { role: f.role }); closeOverlay(); toast("Added to the buying committee"); },
  "ct-email": (f, form) => {
    const c = st.contact(form.dataset.id); const eff = st.can("email.send");
    if (c.dnc || c.consent.email === "withdrawn") return toast(`${c.name} can't be emailed`, "danger");
    if (eff === "deny") return toast("Your role can't send email", "danger");
    if (eff === "approve") {
      st.stage_approval({ type: "email", dealId: f.dealId || null, queue: "org", agent: "Org policy", confidence: 1, title: `Email to ${c.name}: ${f.subject}`,
        reason: "Outbound email needs approval under the org policy", payload: { to: c.email, contactId: c.id, subject: f.subject, body: f.body } });
      toast("Sent to Human Command for approval");
    } else { st.touchContact(c.id, "email", f.subject, f.dealId || null); toast("Email sent"); }
    closeOverlay();
  },
};
