// Organization and administration settings. Each screen checks its permission: without it, controls are disabled.
import * as st from "../store.js";
import * as C from "../catalog.js";
import { esc, I, ago, fmtDate, inr, avatar, statusChip, toast, openModal, modalHead, closeOverlay } from "../ui.js";
import { sw, locked, head, matrix } from "./settings.js";

const gate = (perm, html) => { const ok = st.allowed(perm); return `${ok ? "" : locked(perm)}<fieldset ${ok ? "" : "disabled"} class="m-0 min-w-0 border-0 p-0">${html}</fieldset>`; };
const tabs = (cur, list, act) => `<div class="tabs mb-4 overflow-x-auto">${list.map(([k, l]) => `<button class="tab whitespace-nowrap ${cur === k ? "tab-active" : ""}" data-action="${act}" data-id="${k}">${l}</button>`).join("")}</div>`;
const split = (v) => String(v || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
let peopleTab = "team", salesTab = "pipeline", aiTab = "context", curRole = "rep", auditF = "all";
let imp = { object: "contacts", name: "", headers: [], rows: [], map: {}, createAccts: true, result: null };

// ---------- General ----------
function general() {
  const o = st.state().org;
  return `${head("General", "Your organization's identity, meeting bot and deal currency.")}${gate("admin.org", `
  <form class="card max-w-2xl" data-submit="org-general"><div class="grid gap-3 sm:grid-cols-2">
    <div><label class="label" for="og-n">Organization name</label><input id="og-n" name="name" class="input" required value="${esc(o.name)}"></div>
    <div><label class="label" for="og-i">Industry</label><input id="og-i" name="industry" class="input" value="${esc(o.industry)}"></div>
    <div><label class="label" for="og-b">Note-taker bot name</label><input id="og-b" name="notetaker" class="input" value="${esc(o.notetaker)}"><p class="help">The name the bot joins meetings under, so hosts recognise and admit it.</p></div>
    <div><label class="label" for="og-c">Deal currency</label><select id="og-c" name="currency" class="select"><option>INR</option></select><p class="help">Amounts are stored and reported in INR.</p></div>
    <div><label class="label" for="og-tz">Org timezone</label><select id="og-tz" name="timezone" class="select">${["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London"].map((z) => `<option ${o.timezone === z ? "selected" : ""}>${z}</option>`).join("")}</select></div>
  </div><div class="mt-4 flex justify-end"><button class="btn btn-primary">Save changes</button></div></form>
  <div class="mt-4 grid max-w-2xl gap-4 sm:grid-cols-2">
    ${chipList("Related company domains", "Email with these domains stays internal unless a customer is on it.", o.domains, "domain", "example.com")}
    ${chipList("Shared inboxes", "Tayra reads these and can reply, but won't create deals from them.", o.sharedInboxes, "inbox", "sales@…")}</div>
  <div class="card mt-4 max-w-2xl"><div class="card-header"><span class="card-title">Demo data</span></div><p class="t-help mb-3">This sandbox keeps edits in this browser. Reset to start again with the sample company.</p><button type="button" class="btn btn-danger" data-action="reset-demo">Reset demo data</button></div>`)}`;
}
const chipList = (title, help, items, kind, ph) => `<div class="card"><p class="card-title">${title}</p><p class="t-help mb-3">${help}</p>
  <div class="mb-3 flex flex-wrap gap-1.5">${items.map((x) => `<span class="tag gap-1">${esc(x)}<button type="button" class="text-fg-subtle hover:text-fg" data-action="org-rm" data-kind="${kind}" data-v="${esc(x)}" aria-label="Remove ${esc(x)}">${I("x", "size-3")}</button></span>`).join("") || '<span class="t-help">None yet.</span>'}</div>
  <form class="flex gap-2" data-submit="org-add" data-kind="${kind}"><input name="v" class="input" placeholder="${ph}" required aria-label="Add"><button class="btn btn-secondary">Add</button></form></div>`;

function orgNotifications() {
  const s = st.state();
  return `${head("Organization notifications", "Defaults members inherit and can turn off for themselves. Text messages only go to members who opt in.")}${gate("admin.org", `
  <div class="mb-4 flex items-end gap-4"><div><label class="label" for="on-t">Org briefing time</label><input id="on-t" type="time" class="input w-36" value="${esc(s.briefTime.org)}" data-change="org-brief-time"></div></div>
  ${matrix((t, c) => !!s.notifOrg[t]?.[c], "notif-org")}
  <div class="card mt-4 max-w-2xl"><div class="card-header"><span class="card-title">Shared channel delivery</span><span class="t-help">team channels, set up under Integrations</span></div>
    <div class="divide-y divide-line">${C.NOTIF_TYPES.filter(([, , , ch]) => ch.includes("slack_dm")).map(([k, l]) => `<div class="flex items-center justify-between gap-3 py-2"><span class="text-body">${esc(l)}</span>
      <input class="input input-quiet h-8 w-48" placeholder="#channel" value="${esc(s.sharedChannels[k]?.slack || "")}" data-change="shared-ch" data-t="${k}" aria-label="${esc(l)} Slack channel"></div>`).join("")}</div>
    ${s.integrations.slack ? "" : '<p class="help mt-2">Slack isn\'t connected yet, so nothing is posted. Connect it under Integrations.</p>'}</div>`)}`;
}

// ---------- People & access ----------
function people() {
  const T = [["team", "Team"], ["chart", "Org chart"], ["roles", "Roles and permissions"], ["policy", "Organization policy"]];
  const body = { team, chart, roles, policy }[peopleTab]();
  return `${head("People and access", "Who belongs to the organization, how the team is structured and what each role can do.")}${tabs(peopleTab, T, "people-tab")}${body}`;
}
function team() {
  const s = st.state(); const owners = s.users.filter((u) => u.roleKey === "owner" && u.status === "active").length;
  return gate("admin.team", `<div class="table-wrap"><table class="table"><thead><tr><th>Member</th><th>Role</th><th>Reports to</th><th>Status</th><th></th></tr></thead><tbody>
  ${s.users.map((u) => { const lastOwner = u.roleKey === "owner" && owners <= 1; const below = st.reportsOf(u.id); return `<tr>
    <td><div class="flex items-center gap-2">${avatar(u.name)}<div><p class="font-medium text-fg">${esc(u.name)}${u.id === s.me ? ' <span class="t-help">(you)</span>' : ""}</p><p class="text-label text-fg-subtle">${esc(u.email)} · ${esc(u.title)}</p></div></div></td>
    <td><select class="select input-quiet h-8 w-36" data-change="mem-role" data-id="${u.id}" ${lastOwner ? 'disabled title="The last owner keeps the Owner role"' : ""} aria-label="Role">${s.roles.map((r) => `<option value="${r.key}" ${u.roleKey === r.key ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></td>
    <td><select class="select input-quiet h-8 w-40" data-change="mem-mgr" data-id="${u.id}" aria-label="Manager"><option value="">No manager</option>${s.users.filter((x) => x.id !== u.id && !below.includes(x.id)).map((x) => `<option value="${x.id}" ${u.managerId === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></td>
    <td>${statusChip(u.status === "active" ? "success" : "neutral", u.status)}</td>
    <td class="text-right">${u.id !== s.me && !lastOwner ? `<button class="btn btn-quiet btn-sm" data-action="mem-status" data-id="${u.id}">${u.status === "active" ? "Suspend" : "Restore"}</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
  <form class="card mt-4 grid gap-3 sm:grid-cols-[1fr_160px_180px_auto] sm:items-end" data-submit="invite">
    <div><label class="label" for="iv-e">Invite by email</label><input id="iv-e" name="email" type="email" class="input" required placeholder="name@northstar.example"></div>
    <div><label class="label" for="iv-r">Role</label><select id="iv-r" name="roleKey" class="select">${s.roles.map((r) => `<option value="${r.key}" ${r.key === "rep" ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></div>
    <div><label class="label" for="iv-m">Reports to</label><select id="iv-m" name="managerId" class="select"><option value="">No manager</option>${s.users.map((x) => `<option value="${x.id}" ${x.roleKey === "manager" ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
    <button class="btn btn-primary">Send invite</button></form>
  ${s.invites.length ? `<div class="card mt-4"><div class="card-header"><span class="card-title">Pending invitations</span><span class="count">${s.invites.length}</span></div><ul class="divide-y divide-line">${s.invites.map((v) => `<li class="flex flex-wrap items-center justify-between gap-2 py-2"><div><p class="text-body font-medium">${esc(v.email)}</p><p class="text-label text-fg-subtle">${esc(st.role(v.roleKey)?.name)} · sent ${ago(v.at)} by ${esc(st.user(v.by)?.name)}</p></div>
    <div class="flex gap-2"><button type="button" class="btn btn-secondary btn-sm" data-action="inv-accept" data-id="${v.id}" title="In production the invitee accepts from their email">Mark accepted</button><button type="button" class="btn btn-quiet btn-sm" data-action="inv-revoke" data-id="${v.id}">Revoke</button></div></li>`).join("")}</ul></div>` : ""}`);
}
function chart() {
  const s = st.state();
  const node = (u) => { const kids = s.users.filter((x) => x.managerId === u.id); return `<li><div class="flex items-center gap-2 rounded-btn border border-line bg-surface px-3 py-2">${avatar(u.name)}<div><p class="text-body font-medium">${esc(u.name)}${u.status !== "active" ? ` <span class="t-help">(${u.status})</span>` : ""}</p><p class="text-label text-fg-subtle">${esc(u.title)} · ${esc(st.role(u.roleKey)?.name)}</p></div></div>
    ${kids.length ? `<ul class="ml-5 mt-2 space-y-2 border-l border-line pl-4">${kids.map(node).join("")}</ul>` : ""}</li>`; };
  return `<p class="t-help mb-3">Reporting lines decide who sees whose deals (Your team's records) and who approves what. Change a manager on the Team tab.</p>
    <ul class="max-w-xl space-y-2">${s.users.filter((u) => !u.managerId || !st.user(u.managerId)).map(node).join("")}</ul>`;
}
function roles() {
  const s = st.state(); const r = st.role(curRole) || s.roles[0]; const editable = r.key !== "owner";
  const members = (k) => s.users.filter((u) => u.roleKey === k);
  return gate("admin.roles", `<div class="grid gap-4 lg:grid-cols-[240px_1fr]"><div class="space-y-1">
    ${s.roles.map((x) => `<button type="button" class="nav-item w-full ${x.key === r.key ? "nav-item-active" : ""}" data-action="role-pick" data-id="${x.key}"><span class="size-2 rounded-pill ${{ pending: "bg-pending", success: "bg-success", info: "bg-brand" }[x.color] || "bg-violet"}"></span><span class="flex-1 text-left">${esc(x.name)}</span><span class="text-label text-fg-subtle">${x.perms.length} · ${members(x.key).length}</span></button>`).join("")}
    <form class="card mt-3 space-y-2" data-submit="role-new"><p class="card-title">New role</p><input name="name" class="input" required placeholder="e.g. Sales engineer" aria-label="Role name">
      <select name="copy" class="select" aria-label="Start from">${s.roles.map((x) => `<option value="${x.key}" ${x.key === "rep" ? "selected" : ""}>Start from ${esc(x.name)}</option>`).join("")}</select><button class="btn btn-secondary w-full">Create role</button></form></div>
  <div class="card"><div class="card-header"><div><p class="card-title">${esc(r.name)}${r.system ? ' <span class="tag ml-1">System</span>' : ""}</p><p class="t-help">${esc(r.desc || "")} · ${members(r.key).map((u) => esc(u.name)).join(", ") || "no members"}</p></div>
    ${!r.system ? `<button type="button" class="btn btn-quiet btn-sm" data-action="role-del" data-id="${r.key}" ${members(r.key).length ? 'disabled title="Move its members to another role first"' : ""}>Delete role</button>` : ""}</div>
    <p class="mb-3 text-label text-fg-muted">${r.perms.length} of ${C.PERMS.length} permissions${editable ? "" : " · the Owner role always has every permission"}. The organization policy can still route an allowed action to approval or block it.</p>
    ${C.PERM_GROUPS.map(([g, gl, ps]) => `<div class="mb-4"><p class="t-overline mb-1">${gl} <span class="text-fg-subtle">· ${ps.filter(([k]) => r.perms.includes(k)).length} of ${ps.length}</span></p><div class="divide-y divide-line">
      ${ps.map(([k, l, d]) => `<label class="flex items-center justify-between gap-4 py-2"><span><span class="block text-body">${esc(l)}</span>${d ? `<span class="t-help">${esc(d)}</span>` : ""}</span>${sw(r.perms.includes(k), `data-change="role-perm" data-r="${r.key}" data-p="${k}" ${editable ? "" : "disabled"}`, l)}</label>`).join("")}</div></div>`).join("")}</div></div>`);
}
function policy() {
  const s = st.state(); const cnt = (v) => C.PERMS.filter((k) => (s.policies[k] || "allow") === v).length;
  return gate("admin.roles", `<div class="mb-4 flex flex-wrap items-center gap-2"><p class="t-help flex-1 text-body">A ceiling for every role. <b class="font-medium">Allow</b> leaves the role in control, <b class="font-medium">Approve</b> sends the action to Human Command, <b class="font-medium">Deny</b> blocks it for everyone. AI agents follow the same rules.</p>
    ${statusChip("success", `${cnt("allow")} allow`)}${statusChip("pending", `${cnt("approve")} approve`)}${statusChip("danger", `${cnt("deny")} deny`)}</div>
  ${C.PERM_GROUPS.map(([g, gl, ps]) => `<div class="card mb-3"><p class="t-overline mb-1">${gl}</p><div class="divide-y divide-line">${ps.map(([k, l, d]) => { const v = s.policies[k] || "allow"; return `<div class="flex flex-wrap items-center justify-between gap-3 py-2"><span><span class="block text-body">${esc(l)}</span>${d ? `<span class="t-help">${esc(d)}</span>` : ""}</span>
    <div class="segmented">${["allow", "approve", "deny"].map((x) => `<button type="button" class="segment ${v === x ? "segment-active" : ""}" data-action="pol-set" data-p="${k}" data-v="${x}" ${k === "admin.roles" && x !== "allow" ? 'disabled title="Keep this allowed so someone can still change policy"' : ""}>${x[0].toUpperCase() + x.slice(1)}</button>`).join("")}</div></div>`; }).join("")}</div></div>`).join("")}`);
}

// ---------- Sales setup ----------
function sales() {
  const T = [["pipeline", "Pipeline and gates"], ["fields", "Custom fields"], ["sectors", "Sectors"], ["croles", "Contact roles"], ["classes", "Company types"], ["products", "Products"], ["rules", "Field, quote and meeting rules"]];
  const body = { pipeline, fields, sectors, croles, classes, products, rules }[salesTab]();
  return `${head("Sales setup", "The shared sales model: stages and their gates, fields, taxonomies, products and field rules.")}${tabs(salesTab, T, "sales-tab")}${body}`;
}
function pipeline() {
  const s = st.state();
  return gate("pipelines.manage", `<p class="t-help mb-3 text-body">Each stage's entry criteria are checked on every move, by reps, voice and agents alike. Switch a criterion off to stop enforcing it.</p>
  <ol class="max-w-3xl space-y-2">${st.STAGES.map((x, i) => { const sample = x.gate({ stakeholders: [], specs: [], trials: [], plan: [], quotes: [], order: null, id: "_" }); const n = s.deals.filter((d) => d.stage === x.id).length; return `<li class="card flex gap-3">
    <span class="grid size-6 shrink-0 place-items-center rounded-pill border border-line text-label tabular-nums">${i + 1}</span>
    <div class="flex-1"><p class="text-body font-medium">${esc(x.name)} <span class="t-help">· ${x.prob}% · ${x.kind} · ${n} deal${n === 1 ? "" : "s"}</span></p>
      ${sample.length ? `<div class="mt-1 divide-y divide-line">${sample.map((g) => `<label class="flex items-center justify-between gap-3 py-1.5"><span class="flex items-center gap-1.5 text-label ${st.gateOff(x.id, g.label) ? "text-fg-subtle line-through" : "text-fg-2"}">${I("lock", "size-3")}${esc(g.label)}</span>${sw(!st.gateOff(x.id, g.label), `data-change="gate-toggle" data-s="${x.id}" data-l="${esc(g.label)}"`, g.label)}</label>`).join("")}</div>` : '<p class="text-label text-fg-subtle">No entry criteria</p>'}</div></li>`; }).join("")}</ol>`);
}
function fields() {
  const s = st.state(); const O = { contact: "Contacts", account: "Accounts", deal: "Deals", visit: "Visits" };
  return gate("admin.org", `<div class="table-wrap max-w-4xl"><table class="table"><thead><tr><th>Field</th><th>On</th><th>Type</th><th>Options</th><th>Required</th><th></th></tr></thead><tbody>
  ${s.customFields.map((f) => `<tr><td><p class="font-medium text-fg">${esc(f.label)}</p><p class="font-mono text-caption text-fg-subtle">${esc(f.key)}</p></td><td>${O[f.object]}</td><td>${esc(f.type)}</td><td class="text-fg-muted">${esc(f.options.join(", ") || "—")}</td>
    <td>${sw(f.required, `data-change="cf-req" data-id="${f.id}"`, `${f.label} required`)}</td><td class="text-right"><button type="button" class="btn btn-quiet btn-sm" data-action="cf-del" data-id="${f.id}">Remove</button></td></tr>`).join("") || '<tr><td colspan="6" class="t-help">No custom fields yet.</td></tr>'}</tbody></table></div>
  <form class="card mt-4 grid max-w-4xl gap-3 sm:grid-cols-[1fr_140px_140px_1fr_auto] sm:items-end" data-submit="cf-add">
    <div><label class="label" for="cf-l">Label</label><input id="cf-l" name="label" class="input" required placeholder="e.g. Plant shift pattern"></div>
    <div><label class="label" for="cf-o">On</label><select id="cf-o" name="object" class="select">${Object.entries(O).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
    <div><label class="label" for="cf-t">Type</label><select id="cf-t" name="type" class="select">${["text", "number", "date", "select", "boolean"].map((t) => `<option>${t}</option>`).join("")}</select></div>
    <div><label class="label" for="cf-op">Options (for select)</label><input id="cf-op" name="options" class="input" placeholder="Comma-separated"></div>
    <button class="btn btn-primary">Add field</button></form>
  <p class="help mt-2">Contact and account fields show on their forms and detail pages; deal fields show in the deal's side panel.</p>`);
}
function sectors() {
  const s = st.state(); const n = (x) => s.accounts.filter((a) => a.industry === x).length;
  return gate("admin.org", `<p class="t-help mb-3 text-body">Rename to tidy spelling everywhere, or merge variants into one. Accounts move with the change.</p>
  <div class="table-wrap max-w-2xl"><table class="table"><thead><tr><th>Sector</th><th class="num">Accounts</th><th>Merge into</th></tr></thead><tbody>${s.sectors.map((x) => `<tr>
    <td><input class="input input-quiet h-8" value="${esc(x)}" data-change="sector-rename" data-old="${esc(x)}" aria-label="Sector name"></td><td class="num">${n(x)}</td>
    <td><select class="select input-quiet h-8 w-48" data-change="sector-merge" data-old="${esc(x)}" aria-label="Merge ${esc(x)} into"><option value="">—</option>${s.sectors.filter((y) => y !== x).map((y) => `<option>${esc(y)}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>
  <form class="mt-3 flex max-w-2xl gap-2" data-submit="sector-add"><input name="v" class="input" required placeholder="New sector" aria-label="New sector"><button class="btn btn-secondary">Add</button></form>`);
}
function croles() {
  const s = st.state();
  return `<p class="t-help mb-3 text-body">The roles a contact can hold on a deal. Health and stage gates expect certain roles by certain stages.</p>
  <div class="table-wrap max-w-3xl"><table class="table"><thead><tr><th>Role</th><th>Expected from</th><th class="num">On deals</th></tr></thead><tbody>${Object.entries(st.ROLE_LABEL).map(([k, l]) => { const from = st.STAGES.find((x) => (st.REQUIRED_ROLES[x.id] || []).includes(k)); return `<tr>
    <td class="font-medium text-fg">${esc(l)}</td><td>${from ? esc(from.name) : '<span class="text-fg-subtle">Optional</span>'}</td><td class="num">${s.deals.filter((d) => d.stakeholders.some((x) => x.role === k)).length}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function classes() {
  const s = st.state(); const n = (x) => s.accounts.filter((a) => a.classification === x).length;
  return gate("admin.org", `<p class="t-help mb-3 text-body">How a company relates to you. Meeting brief rules can target these.</p>
  <div class="table-wrap max-w-xl"><table class="table"><thead><tr><th>Type</th><th class="num">Accounts</th><th></th></tr></thead><tbody>${s.classifications.map((x) => `<tr><td class="font-medium text-fg">${esc(x)}</td><td class="num">${n(x)}</td>
    <td class="text-right">${n(x) ? "" : `<button type="button" class="btn btn-quiet btn-sm" data-action="cls-del" data-v="${esc(x)}">Remove</button>`}</td></tr>`).join("")}</tbody></table></div>
  <form class="mt-3 flex max-w-xl gap-2" data-submit="cls-add"><input name="v" class="input" required placeholder="e.g. OEM" aria-label="New type"><button class="btn btn-secondary">Add</button></form>`);
}
function products() {
  const s = st.state(); const used = (sku) => s.deals.filter((d) => d.lines.some((l) => l.sku === sku)).length;
  return gate("products.manage", `<label class="card mb-4 flex max-w-4xl items-start justify-between gap-4"><span><span class="block text-body font-medium">Ask for a reason when a price is discounted</span><span class="t-help">Reps say why when a quote goes out below list. Turn off to make it optional.</span></span>${sw(s.org.priceReasonRequired, 'data-change="price-reason"', "Require a reason")}</label>
  <div class="table-wrap max-w-4xl"><table class="table"><thead><tr><th>Product</th><th>Category</th><th class="num">List price (₹)</th><th class="num">On deals</th><th>Active</th></tr></thead><tbody>${s.products.map((p) => `<tr class="${p.archived ? "opacity-60" : ""}">
    <td><input class="input input-quiet h-8 font-medium" value="${esc(p.name)}" data-change="prod-name" data-id="${p.sku}" aria-label="Name"><p class="px-2.5 font-mono text-caption text-fg-subtle">${esc(p.sku)}</p></td>
    <td><input class="input input-quiet h-8 w-36" value="${esc(p.category)}" data-change="prod-cat" data-id="${p.sku}" aria-label="Category"></td>
    <td class="num"><input type="number" min="0" step="1000" class="input input-quiet h-8 w-32 text-right" value="${p.price}" data-change="prod-price" data-id="${p.sku}" aria-label="List price"></td>
    <td class="num">${used(p.sku)}</td><td>${sw(!p.archived, `data-change="prod-active" data-id="${p.sku}"`, `${p.name} active`)}</td></tr>`).join("")}</tbody></table></div>
  <form class="card mt-4 grid max-w-4xl gap-3 sm:grid-cols-[1fr_140px_140px_140px_auto] sm:items-end" data-submit="prod-add">
    <div><label class="label" for="pr-n">Name</label><input id="pr-n" name="name" class="input" required></div><div><label class="label" for="pr-s">Code (SKU)</label><input id="pr-s" name="sku" class="input" required></div>
    <div><label class="label" for="pr-c">Category</label><input id="pr-c" name="category" class="input" list="pcat"><datalist id="pcat">${[...new Set(s.products.map((p) => p.category))].map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div>
    <div><label class="label" for="pr-p">List price (₹)</label><input id="pr-p" name="price" type="number" min="0" class="input" required></div><button class="btn btn-primary">Add product</button></form>
  <p class="help mt-2">Archived products stay on existing quotes but can't be added to new ones.</p>`);
}
function rules() {
  const s = st.state(), o = s.org;
  return gate("admin.org", `<div class="grid max-w-3xl gap-4">
  <div class="card"><p class="card-title mb-3">Quotes</p><label class="label" for="r-d">Rep discount limit (%)</label><input id="r-d" type="number" min="0" max="40" class="input max-w-32" value="${s.settings.repDiscountLimit}" data-change="disc-limit"><p class="help">Quotes above this go to Manager approvals. The org policy for "Discount above the limit" decides who can skip that.</p></div>
  <div class="card"><p class="card-title mb-3">Field visits</p><div class="grid gap-3 sm:grid-cols-4">
    <div><label class="label" for="r-g">Check-in radius (m)</label><input id="r-g" type="number" min="50" step="50" class="input" value="${o.geofenceM}" data-change="geofence"></div>
    ${["A", "B", "C"].map((t) => `<div><label class="label" for="r-v${t}">Tier ${t}: visit every (days)</label><input id="r-v${t}" type="number" min="1" class="input" value="${o.visitEvery[t]}" data-change="cadence" data-id="${t}"></div>`).join("")}</div>
    <p class="help mt-2">Check-ins further than the radius from the site are flagged, not blocked. Accounts past their visit cadence show as due.</p>
    <label class="mt-3 flex items-center justify-between gap-4 border-t border-line pt-3"><span><span class="block text-body font-medium">Show deals on a map</span><span class="t-help">Adds the map to Visits and the pipeline.</span></span>${sw(o.dealMap, 'data-change="deal-map"', "Show deals on a map")}</label></div>
  <div class="card"><p class="card-title mb-1">Meetings</p><div class="divide-y divide-line">
    ${[["autoJoin", "Note-taker auto-joins customer meetings", "Joins eligible meetings from the team's calendars"], ["video", "Record video", "Store video, not just audio and transcript"], ["internal", "Join internal meetings", "Record team meetings for notes and action items"], ["internalActions", "Action items from internal meetings", "Owners and due dates; reps review them before they're added"]]
      .map(([k, l, d]) => `<label class="flex items-center justify-between gap-4 py-2.5"><span><span class="block text-body">${l}</span><span class="t-help">${d}</span></span>${sw(o.meetings[k], `data-change="meet-rule" data-id="${k}" ${k === "internalActions" && !o.meetings.internal ? "disabled" : ""}`, l)}</label>`).join("")}</div>
    <p class="help mt-2">Each participant's recording consent is captured before the transcript is kept.</p></div></div>`);
}

// ---------- AI & automation ----------
const AGENTS = [["briefing", "Morning briefing", "Daily summary of visits, tasks and risks, spoken on request"], ["guard", "Deal guard", "Enforces stage gates and discount limits; stages manager approvals"],
  ["crm", "CRM update", "Proposes stage, field and buying-committee changes from visits"], ["followup", "Follow-up writer", "Drafts customer emails from visits and deal context"]];
const LEVELS = [["act", "Acts and logs"], ["propose", "Proposes, rep approves"], ["draft", "Drafts, never sends"], ["off", "Off"]];
function aiAuto() {
  const T = [["context", "Company context"], ["briefs", "Meeting briefs"], ["agents", "AI agents"], ["automations", "Automations"]];
  const body = { context, briefs, agents, automations }[aiTab]();
  return `${head("AI and automation", "What Tayra knows about the business, what every brief must contain, and how much the agents may do alone.")}${tabs(aiTab, T, "ai-tab")}${body}`;
}
function context() {
  const x = st.state().orgContext;
  return gate("admin.org", `<form class="card grid max-w-3xl gap-3" data-submit="org-ctx">
    <div><label class="label" for="cx-o">What you sell</label><textarea id="cx-o" name="offering" class="textarea min-h-20">${esc(x.offering)}</textarea><p class="help">Customer-safe: Tayra may say this to customers.</p></div>
    <div><label class="label" for="cx-i">Ideal customer</label><textarea id="cx-i" name="icp" class="textarea min-h-20">${esc(x.icp)}</textarea></div>
    <div class="grid gap-3 sm:grid-cols-2"><div><label class="label" for="cx-s">Customer segments</label><input id="cx-s" name="segments" class="input" value="${esc(x.segments.join(", "))}"></div><div><label class="label" for="cx-g">Target geography</label><input id="cx-g" name="geography" class="input" value="${esc(x.geography.join(", "))}"></div></div>
    <div><label class="label" for="cx-c">Competitors</label><input id="cx-c" name="competitors" class="input" value="${esc(x.competitors.join(", "))}"></div>
    <div><label class="label" for="cx-n">Internal rules</label><textarea id="cx-n" name="internal" class="textarea min-h-16">${esc(x.internal)}</textarea><p class="help">Internal only. Never shown to customers.</p></div>
    <div class="flex justify-end"><button class="btn btn-primary">Save</button></div></form>`);
}
function briefs() {
  const b = st.state().briefRules;
  return gate("briefings.manage", `<form class="card grid max-w-3xl gap-4" data-submit="brief-rules">
    <label class="flex items-center justify-between gap-4"><span><span class="block text-body font-medium">Use brief rules</span><span class="t-help">Off: Tayra briefs every external meeting and visit. On: only those that match below.</span></span><label class="switch"><input type="checkbox" name="enabled" ${b.enabled ? "checked" : ""}></label></label>
    <div><p class="label">Brief meetings with</p><div class="flex flex-wrap gap-x-5 gap-y-2">${st.state().classifications.map((c) => `<label class="flex items-center gap-2 text-body"><input type="checkbox" class="checkbox" name="cls_${c}" ${b.classes.includes(c) ? "checked" : ""}>${esc(c)}</label>`).join("")}</div></div>
    <div><label class="label" for="br-v">Only deals worth at least (₹)</label><input id="br-v" name="minValue" type="number" min="0" step="100000" class="input max-w-48" value="${b.minValue}"></div>
    <div><p class="label">Every brief must include</p><div class="grid gap-2 sm:grid-cols-2">${C.BRIEF_SECTIONS.map(([k, l]) => `<label class="flex items-center gap-2 text-body"><input type="checkbox" class="checkbox" name="sec_${k}" ${b.sections.includes(k) ? "checked" : ""}>${l}</label>`).join("")}</div></div>
    <div class="flex justify-end"><button class="btn btn-primary">Save rules</button></div></form>`);
}
function agents() {
  const s = st.state();
  return gate("agents.manage", `<div class="card max-w-3xl"><div class="divide-y divide-line">${AGENTS.map(([k, n, d]) => `<div class="flex flex-wrap items-center justify-between gap-3 py-3"><div><p class="text-body font-medium">${esc(n)}</p><p class="t-help">${esc(d)}</p></div>
    <select class="select input-quiet h-8 w-52 text-ui" data-change="agent-level" data-id="${k}" aria-label="${esc(n)} autonomy">${LEVELS.map(([v, l]) => `<option value="${v}" ${s.settings.agents[k] === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>`).join("")}</div>
    <p class="help mt-2">Customer-facing messages are always drafts until someone approves them in Human Command. Agents also obey the organization policy.</p></div>`);
}
function automations() {
  const A = st.state().automations;
  const row = (k, l, d, extra = "", lock = false) => `<div class="flex flex-wrap items-center justify-between gap-3 py-3"><div class="min-w-0 flex-1"><p class="text-body font-medium">${l}</p><p class="t-help">${d}</p></div>${extra}${lock ? `<span class="flex items-center gap-1 text-label text-fg-subtle">${I("lock", "size-3")}Always on</span>` : sw(A[k].on, `data-change="auto-on" data-id="${k}"`, l)}</div>`;
  const days = (k) => `<label class="flex items-center gap-2 text-label text-fg-muted">after<input type="number" min="1" class="input input-quiet h-8 w-16 text-right" value="${A[k].days}" data-change="auto-days" data-id="${k}" aria-label="Days">days</label>`;
  return gate("automations.manage", `<div class="card max-w-3xl"><div class="divide-y divide-line">
    ${row("quiet_task", "Quiet deal → re-engage task", "When an open deal has no activity, give its owner a high-priority task.", days("quiet_task"))}
    ${row("stale_quote", "Quote about to expire → follow-up task", "When a sent quote is close to expiry, ask the owner to confirm or extend it.", days("stale_quote"))}
    ${row("gate_tasks", "Blocked stage move → offer fix tasks", "When a stage gate blocks a move, offer one task per missing criterion.")}
    ${row("discount_guard", "Discount above the limit → manager approval", "Quotes above the rep limit wait in Human Command.", "", true)}</div>
    <div class="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3"><p class="t-help">Rules run once a day when the app opens. Last run: ${st.state().autoRanOn ? fmtDate(st.state().autoRanOn) : "never"}.</p><button type="button" class="btn btn-secondary btn-sm" data-action="auto-run">Run now</button></div></div>`);
}

// ---------- Integrations ----------
function integrations() {
  const s = st.state();
  return `${head("Integrations", "Shared services for the whole organization.")}${gate("admin.integrations", `<div class="grid max-w-3xl gap-2">${C.ORG_PROVIDERS.map(([k, l, d, ic, mode]) => { const c = s.integrations[k]; return `<div class="card flex items-center gap-3">
    <span class="grid size-9 shrink-0 place-items-center rounded-btn border border-line bg-surface-muted">${I(ic, "size-4")}</span>
    <div class="min-w-0 flex-1"><p class="text-body font-medium">${esc(l)} <span class="tag ml-1">${{ live: "Live read", sync: "Two-way sync", notify: "Notifications" }[mode]}</span></p><p class="t-help">${esc(d)}</p>${c ? `<p class="text-caption text-success-ink">Connected ${ago(c.at)} by ${esc(st.user(c.by)?.name || "")}</p>` : ""}</div>
    ${k === "meerkats" ? `<a class="btn btn-secondary btn-sm" href="#live">Open Meerkats live</a>` : `<button type="button" class="btn ${c ? "btn-secondary" : "btn-primary"} btn-sm" data-action="int-toggle" data-id="${k}">${c ? "Disconnect" : "Connect"}</button>`}</div>`; }).join("")}</div>
  <p class="help mt-2 max-w-3xl">Meerkats is live through the crm connector. The others are recorded in this demo but don't sign in to the provider.</p>`)}`;
}

// ---------- Administration ----------
const FIELDS = { contacts: [["name", "Full name"], ["title", "Title"], ["account", "Account (company name)"], ["email", "Email"], ["phone", "Phone"], ["whatsapp", "WhatsApp"], ["department", "Department"]],
  accounts: [["name", "Company name"], ["industry", "Industry"], ["tier", "Tier (A/B/C)"], ["classification", "Relationship"], ["domain", "Domain"], ["city", "City"], ["siteName", "Site name"]] };
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) { const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
const guess = (h, obj) => { const t = h.toLowerCase().replace(/[^a-z]/g, ""); return (FIELDS[obj].find(([k, l]) => t === k.toLowerCase() || t === l.toLowerCase().replace(/[^a-z]/g, "") || (k === "name" && /^(fullname|name|contactname|companyname|company)$/.test(t) && (obj === "accounts" || t !== "company")) || (k === "account" && /company|account|organi[sz]ation/.test(t)) || (k === "phone" && /phone|mobile/.test(t)) || (k === "title" && /title|designation/.test(t)) || (k === "industry" && /industry|sector/.test(t))) || [""])[0]; };
function importer() {
  const s = st.state(); const r = imp.result;
  return `${head("CRM import", "Bring contacts or accounts in from a CRM export or spreadsheet. Duplicates are matched and updated, not copied.")}${gate("admin.import", `
  <div class="card max-w-4xl">
    <div class="mb-3 segmented">${[["contacts", "Contacts"], ["accounts", "Accounts"]].map(([k, l]) => `<button type="button" class="segment ${imp.object === k ? "segment-active" : ""}" data-action="imp-obj" data-id="${k}">${l}</button>`).join("")}</div>
    <div class="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"><div><label class="label" for="imp-f">CSV file</label><input id="imp-f" type="file" accept=".csv,text/csv" class="input pt-1.5" data-change="imp-file"></div><span class="t-help pb-2">or paste below</span></div>
    <textarea id="imp-paste" class="textarea mt-3 min-h-24 font-mono text-label" placeholder="name,title,company,email,phone&#10;Ravi Kumar,Plant Head,Kaveri Foods,ravi@kaverifoods.example,+91 98450 00000"></textarea>
    <div class="mt-2 flex justify-end"><button type="button" class="btn btn-secondary btn-sm" data-action="imp-paste">Read pasted rows</button></div></div>
  ${imp.headers.length ? `<div class="card mt-4 max-w-4xl"><div class="card-header"><span class="card-title">Map columns · ${imp.rows.length} rows${imp.name ? ` from ${esc(imp.name)}` : ""}</span></div>
    <div class="overflow-x-auto"><table class="table"><thead><tr><th>Column in file</th><th>Field</th><th>Sample</th></tr></thead><tbody>${imp.headers.map((h, i) => `<tr><td class="font-medium text-fg">${esc(h)}</td>
      <td><select class="select input-quiet h-8 w-56" data-change="imp-map" data-i="${i}" aria-label="Field for ${esc(h)}"><option value="">Skip</option>${FIELDS[imp.object].map(([k, l]) => `<option value="${k}" ${imp.map[i] === k ? "selected" : ""}>${l}</option>`).join("")}</select></td>
      <td class="text-fg-muted">${esc(imp.rows.slice(0, 2).map((r) => r[i]).filter(Boolean).join(" · "))}</td></tr>`).join("")}</tbody></table></div>
    ${imp.object === "contacts" ? `<label class="mt-3 flex items-center gap-2 text-body"><input type="checkbox" class="checkbox" data-change="imp-create" ${imp.createAccts ? "checked" : ""}> Create accounts that don't exist yet</label>` : ""}
    <div class="mt-3 flex items-center justify-between gap-3"><p class="t-help">Contacts match on email, accounts on name. Matches are updated; blank cells never overwrite.</p><button type="button" class="btn btn-primary" data-action="imp-run" ${Object.values(imp.map).includes("name") ? "" : 'disabled title="Map a column to the name field"'}>Import ${imp.rows.length} rows</button></div></div>` : ""}
  ${r ? `<div class="card-muted mt-4 max-w-4xl text-body">Imported: ${r.created} created, ${r.updated} updated, ${r.skipped} skipped${r.errors.length ? ` · ${esc(r.errors.slice(0, 3).join("; "))}` : ""}.</div>` : ""}
  <div class="card mt-4 max-w-4xl"><div class="card-header"><span class="card-title">History</span></div>${s.imports.length ? `<ul class="divide-y divide-line">${s.imports.map((j) => `<li class="flex justify-between gap-3 py-2"><span class="text-body">${esc(j.file || "Pasted rows")} · ${esc(j.object)}</span><span class="text-label text-fg-muted">${j.counts.created} created · ${j.counts.updated} updated · ${j.counts.skipped} skipped · ${esc(st.user(j.by)?.name)} · ${ago(j.at)}</span></li>`).join("")}</ul>` : '<p class="t-help">No imports yet.</p>'}</div>`)}`;
}
function runImport() {
  const s = st.state(); const out = { created: 0, updated: 0, skipped: 0, errors: [] };
  const val = (row, k) => { const i = Object.keys(imp.map).find((j) => imp.map[j] === k); return i === undefined ? "" : (row[i] || "").trim(); };
  {
    for (const row of imp.rows) {
      const name = val(row, "name"); if (!name) { out.skipped++; continue; }
      if (imp.object === "accounts") {
        const ex = s.accounts.find((a) => a.name.toLowerCase() === name.toLowerCase());
        const patch = Object.fromEntries([["industry", val(row, "industry")], ["tier", /^[ABC]$/i.test(val(row, "tier")) ? val(row, "tier").toUpperCase() : ""], ["classification", s.classifications.includes(val(row, "classification").toLowerCase()) ? val(row, "classification").toLowerCase() : ""], ["domain", val(row, "domain")]].filter(([, v]) => v));
        if (ex) { Object.assign(ex, patch); out.updated++; } else { st.createAccount({ name, ...patch, siteName: val(row, "siteName") || "Main site", city: val(row, "city") }); out.created++; }
      } else {
        const email = val(row, "email"), phone = val(row, "phone"), acctName = val(row, "account");
        let a = acctName ? s.accounts.find((x) => x.name.toLowerCase() === acctName.toLowerCase()) : null;
        if (!a && acctName && imp.createAccts) a = st.createAccount({ name: acctName, classification: "prospect", siteName: "Main site" });
        if (!a) { out.skipped++; out.errors.push(`${name}: no matching account`); continue; }
        const ex = email ? s.contacts.find((c) => c.email && c.email.toLowerCase() === email.toLowerCase()) : s.contacts.find((c) => c.accountId === a.id && c.name.toLowerCase() === name.toLowerCase());
        const patch = Object.fromEntries([["title", val(row, "title")], ["phone", phone], ["whatsapp", val(row, "whatsapp")], ["department", val(row, "department")], ["email", email]].filter(([, v]) => v));
        if (ex) { Object.assign(ex, patch); out.updated++; } else if (!email && !phone && !val(row, "whatsapp")) { out.skipped++; out.errors.push(`${name}: no email or phone`); } else { st.createContact({ name, accountId: a.id, source: "system", ...patch }); out.created++; }
      }
    }
  }
  st.mutate(() => s.imports.unshift({ id: st.uid("im"), at: st.nowIso(), by: s.me, object: imp.object, file: imp.name, counts: { created: out.created, updated: out.updated, skipped: out.skipped } }),
    "import.completed", `${imp.object}: ${out.created} created, ${out.updated} updated, ${out.skipped} skipped${imp.name ? ` from ${imp.name}` : ""}`);
  imp = { ...imp, headers: [], rows: [], map: {}, result: out };
}
function api() {
  const s = st.state(); const mine = s.tokens.filter((t) => !t.revokedAt);
  return `${head("API and MCP", "How Field CRM talks to Meerkats, and tokens for scripts and AI tools.")}${gate("admin.integrations", `
  <div class="card max-w-3xl"><div class="card-header"><span class="card-title">Meerkats MCP connector</span>${statusChip("success", "In use")}</div>
    <p class="text-body text-fg-2">This app reads and writes your Meerkats workspace through the <span class="font-mono text-label">crm</span> MCP server: workspaces, lead stages and stats, leads, timelines, stage moves, event logging, the approval inbox and knowledge questions. Every write asks for confirmation first.</p>
    <a class="link mt-2 inline-block text-body" href="#live">Open Meerkats live</a></div>
  <div class="card mt-4 max-w-3xl"><div class="card-header"><span class="card-title">Developer tokens</span><span class="count">${mine.length}</span></div>
    <p class="t-help mb-3">Personal tokens for command-line tools and AI apps that can't sign in. Only a hash is kept, so a token is shown once. Changes made with a token follow the organization policy.</p>
    ${s.tokens.length ? `<div class="overflow-x-auto"><table class="table"><thead><tr><th>Name</th><th>Token</th><th>Access</th><th>Created</th><th></th></tr></thead><tbody>${s.tokens.map((t) => `<tr class="${t.revokedAt ? "opacity-60" : ""}"><td class="font-medium text-fg">${esc(t.name)}</td><td class="font-mono text-label">${esc(t.prefix)}…</td><td>${t.canWrite ? "Read and write" : "Read only"}</td><td class="text-fg-muted">${ago(t.at)} · ${esc(st.user(t.by)?.name)}</td>
      <td class="text-right">${t.revokedAt ? '<span class="t-help">Revoked</span>' : `<button type="button" class="btn btn-quiet btn-sm" data-action="tok-revoke" data-id="${t.id}">Revoke</button>`}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <form class="mt-3 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end" data-submit="tok-new"><div><label class="label" for="tk-n">Token name</label><input id="tk-n" name="name" class="input" required placeholder="e.g. Claude Desktop on my laptop"></div>
      <label class="flex h-9 items-center gap-2 text-body"><input type="checkbox" class="checkbox" name="write" checked> Can make changes</label><button class="btn btn-primary">Create token</button></form></div>`)}`;
}
function audit() {
  const s = st.state();
  const decided = s.approvals.filter((a) => a.status !== "pending"); const ai = decided.filter((a) => a.agent !== "Org policy");
  const ok = ai.filter((a) => a.status === "approved").length, no = ai.filter((a) => a.status === "rejected").length;
  const conf = ai.length ? Math.round((ai.reduce((x, a) => x + (a.confidence || 0), 0) / ai.length) * 100) : 0;
  const rows = [...decided.map((a) => ({ at: a.decidedAt || a.createdAt, kind: a.agent === "Org policy" ? "policy" : "ai", actor: a.agent, action: `${a.status === "approved" ? "Approved" : "Rejected"} by ${st.user(a.decidedBy)?.name || "someone"}`, detail: a.title, conf: a.confidence })),
    ...s.audit.map((e) => ({ at: e.at, kind: "settings", actor: st.user(e.actorId)?.name || "System", action: e.action, detail: e.detail }))]
    .filter((r) => auditF === "all" || r.kind === auditF).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 80);
  const kpi = (l, v) => `<div class="card"><p class="stat-label">${l}</p><p class="stat-value">${v}</p></div>`;
  return `${head("Audit log", "Every AI agent decision and every settings change, who made it and when.")}
  <div class="mb-4 grid gap-3 sm:grid-cols-5">${kpi("AI actions decided", ai.length)}${kpi("Approved", ok)}${kpi("Rejected", no)}${kpi("Accuracy", ai.length ? Math.round((ok / ai.length) * 100) + "%" : "—")}${kpi("Avg confidence", ai.length ? conf + "%" : "—")}</div>
  <div class="mb-3 segmented">${[["all", "All"], ["ai", "AI agents"], ["policy", "Policy approvals"], ["settings", "Settings changes"]].map(([k, l]) => `<button type="button" class="segment ${auditF === k ? "segment-active" : ""}" data-action="audit-f" data-id="${k}">${l}</button>`).join("")}</div>
  ${rows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="whitespace-nowrap text-fg-muted">${ago(r.at)}</td><td>${esc(r.actor)}</td><td class="font-mono text-label">${esc(r.action)}${r.conf ? ` · ${Math.round(r.conf * 100)}%` : ""}</td><td class="text-fg-2">${esc(r.detail)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty"><p class="t-help">Nothing logged yet.</p></div>'}`;
}
function billing() {
  const s = st.state(); const seats = s.users.filter((u) => u.status === "active").length;
  const month = st.today().slice(0, 7);
  const kpi = (l, v) => `<div class="card"><p class="stat-label">${l}</p><p class="stat-value">${v}</p></div>`;
  return `${head("Billing", "Your plan, seats and usage.")}${gate("admin.billing", `<div class="card max-w-3xl"><div class="card-header"><span class="card-title">${esc(s.billing.plan)} plan</span>${statusChip("pending", `Pilot ends ${fmtDate(s.billing.trialEnds)}`)}</div>
    <p class="text-body">${seats} active seat${seats === 1 ? "" : "s"} · ${s.invites.length} pending invite${s.invites.length === 1 ? "" : "s"}. Pricing for this pilot hasn't been set, so there's nothing to pay yet.</p></div>
  <div class="mt-4 grid max-w-3xl gap-3 sm:grid-cols-4">${kpi("Contacts", s.contacts.filter((c) => !c.archived).length)}${kpi("Accounts", s.accounts.length)}${kpi("Visits this month", s.visits.filter((v) => (v.start || "").slice(0, 7) === month).length)}${kpi("AI actions", s.approvals.length)}</div>`)}`;
}

// [key, label, icon, render, permission needed to see it at all]
export const ORG = [["general", "General", "building", general], ["org-notifications", "Notifications", "alert", orgNotifications], ["people", "People and access", "users", people],
  ["sales", "Sales setup", "kanban", sales], ["ai-automation", "AI and automation", "sparkles", aiAuto], ["integrations", "Integrations", "plug", integrations]];
export const ADMIN = [["import", "CRM import", "file", importer, "admin.import"], ["api", "API and MCP", "db", api, "admin.integrations"], ["audit", "Audit log", "shield", audit, "admin.audit"], ["billing", "Billing", "file", billing, "admin.billing"]];

const M = (fn, a, d) => st.mutate(fn, a, d);
async function sha256(t) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
export const actions = {
  "people-tab": (el) => { peopleTab = el.dataset.id; return true; }, "sales-tab": (el) => { salesTab = el.dataset.id; return true; }, "ai-tab": (el) => { aiTab = el.dataset.id; return true; },
  "audit-f": (el) => { auditF = el.dataset.id; return true; }, "role-pick": (el) => { curRole = el.dataset.id; return true; },
  "reset-demo": () => { st.resetDemo(); toast("Demo data reset"); },
  "org-rm": (el) => { const k = el.dataset.kind === "domain" ? "domains" : "sharedInboxes"; M((S) => { S.org[k] = S.org[k].filter((x) => x !== el.dataset.v); }, `org.${k}_removed`, el.dataset.v); },
  "mem-status": (el) => { const u = st.user(el.dataset.id); M(() => { u.status = u.status === "active" ? "suspended" : "active"; }, u.status === "active" ? "member.restored" : "member.suspended", u.name); toast(`${u.name} ${u.status === "active" ? "restored" : "suspended"}`); },
  "inv-revoke": (el) => { const v = st.state().invites.find((x) => x.id === el.dataset.id); M((S) => { S.invites = S.invites.filter((x) => x.id !== v.id); }, "invite.revoked", v.email); },
  "inv-accept": (el) => { const s = st.state(); const v = s.invites.find((x) => x.id === el.dataset.id); const name = v.email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    M((S) => { S.invites = S.invites.filter((x) => x.id !== v.id); S.users.push({ id: st.uid("u_"), name, email: v.email, role: v.roleKey === "rep" ? "rep" : v.roleKey === "manager" ? "manager" : "admin", roleKey: v.roleKey, managerId: v.managerId || null, status: "active", title: "", phone: "", timezone: "Asia/Kolkata", callLanguage: "English", pronunciation: "", region: "", initials: "", signature: `${name}\n${S.org.name}` }); }, "member.joined", v.email); toast(`${name} joined`); },
  "role-del": (el) => { const r = st.role(el.dataset.id); M((S) => { S.roles = S.roles.filter((x) => x.key !== r.key); }, "role.deleted", r.name); curRole = "rep"; },
  "pol-set": (el) => { M((S) => { if (el.dataset.v === "allow") delete S.policies[el.dataset.p]; else S.policies[el.dataset.p] = el.dataset.v; }, "policy.changed", `${C.PERM_LABEL[el.dataset.p]} → ${el.dataset.v}`); },
  "cf-del": (el) => { const f = st.state().customFields.find((x) => x.id === el.dataset.id); M((S) => { S.customFields = S.customFields.filter((x) => x.id !== f.id); }, "custom_field.removed", f.label); },
  "cls-del": (el) => M((S) => { S.classifications = S.classifications.filter((x) => x !== el.dataset.v); }, "classification.removed", el.dataset.v),
  "auto-run": () => { st.mutate((S) => { S.autoRanOn = null; }); const n = st.runAutomations(); st.mutate(() => {}, "automations.run", `${n} task${n === 1 ? "" : "s"} created`); toast(n ? `${n} task${n === 1 ? "" : "s"} created` : "Nothing to do right now"); },
  "int-toggle": (el) => { const k = el.dataset.id; M((S) => { if (S.integrations[k]) delete S.integrations[k]; else S.integrations[k] = { status: "connected", at: st.nowIso(), by: S.me }; }, "integration.changed", k); },
  "tok-revoke": (el) => { const t = st.state().tokens.find((x) => x.id === el.dataset.id); M(() => { t.revokedAt = st.nowIso(); }, "token.revoked", t.name); toast("Token revoked"); },
  "imp-obj": (el) => { imp = { ...imp, object: el.dataset.id, map: Object.fromEntries(imp.headers.map((h, i) => [i, guess(h, el.dataset.id)])), result: null }; return true; },
  "imp-paste": () => { const t = document.getElementById("imp-paste").value; if (!t.trim()) return toast("Paste some rows first", "danger"); loadCsv(t, ""); return true; },
  "imp-run": () => { runImport(); toast("Import finished"); },
};
function loadCsv(text, name) { const rows = parseCsv(text); if (rows.length < 2) { toast("Need a header row and at least one data row", "danger"); return; } const [h, ...r] = rows; imp = { ...imp, name, headers: h.map((x) => x.trim()), rows: r, map: Object.fromEntries(h.map((x, i) => [i, guess(x, imp.object)])), result: null }; }
export const changes = {
  "org-brief-time": (v) => M((S) => { S.briefTime.org = v; }, "notifications.org_brief_time", v),
  "notif-org": (v, el) => M((S) => { S.notifOrg[el.dataset.t][el.dataset.c] = el.checked; }, "notifications.org_default", `${el.dataset.t} · ${el.dataset.c} ${el.checked ? "on" : "off"}`),
  "shared-ch": (v, el) => M((S) => { S.sharedChannels[el.dataset.t] = { slack: v.trim() }; }, "notifications.shared_channel", `${el.dataset.t} → ${v || "none"}`),
  "mem-role": (v, el) => { const u = st.user(el.dataset.id); M(() => { u.roleKey = v; u.role = v === "rep" ? "rep" : v === "manager" ? "manager" : "admin"; }, "member.role_changed", `${u.name} → ${st.role(v)?.name}`); toast(`${u.name} is now ${st.role(v)?.name}`); },
  "mem-mgr": (v, el) => { const u = st.user(el.dataset.id); M(() => { u.managerId = v || null; }, "member.manager_changed", `${u.name} → ${v ? st.user(v).name : "no manager"}`); },
  "role-perm": (v, el) => { const r = st.role(el.dataset.r); M(() => { r.perms = el.checked ? [...new Set([...r.perms, el.dataset.p])] : r.perms.filter((p) => p !== el.dataset.p); }, "role.permission", `${r.name}: ${C.PERM_LABEL[el.dataset.p]} ${el.checked ? "on" : "off"}`); },
  "gate-toggle": (v, el) => M((S) => { const k = el.dataset.s; S.settings.gatesOff[k] ??= []; S.settings.gatesOff[k] = el.checked ? S.settings.gatesOff[k].filter((x) => x !== el.dataset.l) : [...S.settings.gatesOff[k], el.dataset.l]; }, "pipeline.gate", `${st.stage(el.dataset.s).name}: "${el.dataset.l}" ${el.checked ? "enforced" : "off"}`),
  "cf-req": (v, el) => { const f = st.state().customFields.find((x) => x.id === el.dataset.id); M(() => { f.required = el.checked; }, "custom_field.required", `${f.label} ${el.checked ? "required" : "optional"}`); },
  "sector-rename": (v, el) => { const old = el.dataset.old, nu = v.trim(); if (!nu || nu === old) return; M((S) => { S.sectors = [...new Set(S.sectors.map((x) => (x === old ? nu : x)))]; S.accounts.forEach((a) => { if (a.industry === old) a.industry = nu; }); }, "sector.renamed", `${old} → ${nu}`); },
  "sector-merge": (v, el) => { if (!v) return; const old = el.dataset.old; M((S) => { S.sectors = S.sectors.filter((x) => x !== old); S.accounts.forEach((a) => { if (a.industry === old) a.industry = v; }); }, "sector.merged", `${old} → ${v}`); toast(`Merged into ${v}`); },
  "price-reason": (v, el) => M((S) => { S.org.priceReasonRequired = el.checked; }, "products.price_reason", String(el.checked)),
  "prod-name": (v, el) => M((S) => { S.products.find((p) => p.sku === el.dataset.id).name = v.trim(); }, "product.renamed", `${el.dataset.id} → ${v}`),
  "prod-cat": (v, el) => M((S) => { S.products.find((p) => p.sku === el.dataset.id).category = v.trim(); }, "product.category", `${el.dataset.id} → ${v}`),
  "prod-price": (v, el) => M((S) => { S.products.find((p) => p.sku === el.dataset.id).price = Math.max(0, +v || 0); }, "product.price", `${el.dataset.id} → ${inr(+v)}`),
  "prod-active": (v, el) => M((S) => { S.products.find((p) => p.sku === el.dataset.id).archived = !el.checked; }, el.checked ? "product.restored" : "product.archived", el.dataset.id),
  "disc-limit": (v) => { M((S) => { S.settings.repDiscountLimit = Math.max(0, Math.min(40, +v || 0)); }, "quotes.discount_limit", `${v}%`); toast("Saved"); },
  geofence: (v) => M((S) => { S.org.geofenceM = Math.max(50, +v || 300); }, "field.geofence", `${v} m`),
  cadence: (v, el) => M((S) => { S.org.visitEvery[el.dataset.id] = Math.max(1, +v || 30); }, "field.visit_cadence", `Tier ${el.dataset.id}: every ${v} days`),
  "deal-map": (v, el) => M((S) => { S.org.dealMap = el.checked; }, "field.deal_map", String(el.checked)),
  "meet-rule": (v, el) => M((S) => { S.org.meetings[el.dataset.id] = el.checked; if (el.dataset.id === "internal" && !el.checked) S.org.meetings.internalActions = false; }, "meetings.rule", `${el.dataset.id} ${el.checked ? "on" : "off"}`),
  "agent-level": (v, el) => { M((S) => { S.settings.agents[el.dataset.id] = v; }, "agent.autonomy", `${el.dataset.id} → ${v}`); toast("Saved"); },
  "auto-on": (v, el) => M((S) => { S.automations[el.dataset.id].on = el.checked; }, "automation.toggled", `${el.dataset.id} ${el.checked ? "on" : "off"}`),
  "auto-days": (v, el) => M((S) => { S.automations[el.dataset.id].days = Math.max(1, +v || 1); }, "automation.threshold", `${el.dataset.id}: ${v} days`),
  "imp-file": async (v, el) => { const f = el.files?.[0]; if (!f) return; loadCsv(await f.text(), f.name); },
  "imp-map": (v, el) => { imp.map[el.dataset.i] = v; },
  "imp-create": (v, el) => { imp.createAccts = el.checked; },
};
export const submits = {
  "org-general": (f) => { M((S) => Object.assign(S.org, { name: f.name.trim(), industry: f.industry.trim(), notetaker: f.notetaker.trim(), timezone: f.timezone }), "org.updated", f.name); toast("Saved"); },
  "org-add": (f, form) => { const k = form.dataset.kind === "domain" ? "domains" : "sharedInboxes"; const v = f.v.trim().toLowerCase(); if (st.state().org[k].includes(v)) return toast("Already added", "danger"); M((S) => S.org[k].push(v), `org.${k}_added`, v); form.reset(); },
  invite: (f, form) => { const s = st.state(); const e = f.email.trim().toLowerCase(); if (s.users.some((u) => u.email.toLowerCase() === e) || s.invites.some((v) => v.email === e)) return toast("Already a member or invited", "danger");
    M((S) => S.invites.unshift({ id: st.uid("iv"), email: e, roleKey: f.roleKey, managerId: f.managerId || null, at: st.nowIso(), by: S.me }), "invite.sent", `${e} as ${st.role(f.roleKey)?.name}`); form.reset(); toast(`Invite sent to ${e}`); },
  "role-new": (f, form) => { const name = f.name.trim(); const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "_"); if (st.role(key)) return toast("A role with that name exists", "danger");
    M((S) => S.roles.push({ key, name, color: "info", system: false, desc: `Custom role, started from ${st.role(f.copy).name}`, perms: [...st.role(f.copy).perms] }), "role.created", name); curRole = key; form.reset(); },
  "cf-add": (f, form) => { const key = f.label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"); const opts = f.options.split(",").map((x) => x.trim()).filter(Boolean);
    if (f.type === "select" && opts.length < 2) return toast("A select field needs at least two options", "danger");
    if (st.state().customFields.some((x) => x.object === f.object && x.key === key)) return toast("That field already exists", "danger");
    M((S) => S.customFields.push({ id: st.uid("cf"), object: f.object, key, label: f.label.trim(), type: f.type, options: opts, required: false }), "custom_field.added", `${f.label} on ${f.object}s`); form.reset(); },
  "sector-add": (f, form) => { const v = f.v.trim(); if (st.state().sectors.includes(v)) return toast("Already listed", "danger"); M((S) => S.sectors.push(v), "sector.added", v); form.reset(); },
  "cls-add": (f, form) => { const v = f.v.trim().toLowerCase(); if (st.state().classifications.includes(v)) return toast("Already listed", "danger"); M((S) => S.classifications.push(v), "classification.added", v); form.reset(); },
  "prod-add": (f, form) => { if (st.state().products.some((p) => p.sku.toLowerCase() === f.sku.trim().toLowerCase())) return toast("That code is taken", "danger");
    M((S) => S.products.push({ sku: f.sku.trim().toUpperCase(), name: f.name.trim(), category: f.category.trim() || "Other", price: Math.max(0, +f.price || 0), archived: false }), "product.added", f.name); form.reset(); toast("Product added"); },
  "org-ctx": (f) => { M((S) => Object.assign(S.orgContext, { offering: f.offering.trim(), icp: f.icp.trim(), segments: split(f.segments), geography: split(f.geography), competitors: split(f.competitors), internal: f.internal.trim() }), "org.context_updated", "Company context"); toast("Saved"); },
  "brief-rules": (f) => { const s = st.state(); M((S) => Object.assign(S.briefRules, { enabled: f.enabled === "on", classes: s.classifications.filter((c) => f[`cls_${c}`] === "on"), minValue: Math.max(0, +f.minValue || 0), sections: C.BRIEF_SECTIONS.map(([k]) => k).filter((k) => f[`sec_${k}`] === "on") }), "briefs.rules_updated", f.enabled === "on" ? "Rules on" : "Brief every meeting"); toast("Saved"); },
  "tok-new": async (f, form) => {
    const raw = "fcrm_" + [...crypto.getRandomValues(new Uint8Array(20))].map((x) => x.toString(16).padStart(2, "0")).join("");
    const hash = await sha256(raw);
    M((S) => S.tokens.unshift({ id: st.uid("tk"), name: f.name.trim(), prefix: raw.slice(0, 11), hash, canWrite: f.write === "on", at: st.nowIso(), by: S.me, revokedAt: null }), "token.created", f.name.trim());
    form.reset();
    openModal(`${modalHead("Copy your token now", "It won't be shown again.")}<div class="modal-body"><p class="code break-all rounded-btn border border-line bg-surface-muted p-3 font-mono text-label" id="tok-raw"></p></div>
      <div class="modal-foot"><button class="btn btn-secondary" data-action="tok-copy">Copy</button><button class="btn btn-primary" data-action="close-overlay">Done</button></div>`);
    document.getElementById("tok-raw").textContent = raw;
  },
};
actions["tok-copy"] = async () => { const t = document.getElementById("tok-raw")?.textContent; try { await navigator.clipboard.writeText(t); toast("Copied"); } catch { toast("Select the token and copy it", "danger"); } };
