// "Meerkats live": the same CRM surfaces, reading and writing the real Meerkats workspace through the viewer's crm connector.
import { live, LiveError } from "../meerkats.js";
import { esc, I, ago, toast, openSheet, closeOverlay, openModal, modalHead } from "../ui.js";

const L = { status: "idle", error: "", workspaces: [], ws: null, stages: [], stats: null, leads: [], total: 0, stage: "", search: "", inbox: [], answer: null, asking: false, tl: null };
const rr = () => window.__rerender();
const errText = (e) => (e instanceof LiveError ? (e.code === "unavailable" ? "The Meerkats connector isn't available in this view. Open the app on claude.ai with the crm connector connected, and allow access when asked." : e.message) : String(e?.message || e));

async function connect() {
  L.status = "loading"; L.error = ""; rr();
  try {
    const w = await live.workspaces(); L.workspaces = w.list; L.ws = L.ws || w.active || w.list[0]?.workspace_id;
    await loadWs(); L.status = "ready";
  } catch (e) { L.status = "error"; L.error = errText(e); }
  rr();
}
async function loadWs() {
  const [stages, stats, inbox] = await Promise.all([live.stages(L.ws), live.stats(L.ws).catch(() => null), live.inbox(L.ws).catch(() => [])]);
  L.stages = stages.filter((s) => s.is_active !== false || (stats?.by_stage || {})[s.slug]); L.stats = stats; L.inbox = inbox;
  await loadLeads();
}
async function loadLeads() { const r = await live.leads(L.ws, { funnel_stage: L.stage || undefined, search: L.search || undefined, limit: 25 }); L.leads = r.rows; L.total = r.total; }

export function render() {
  const head = `<div class="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h1 class="t-h3 flex items-center gap-2">${I("db", "size-5 text-brand")}Meerkats live</h1>
    <p class="t-help mt-1 text-body">Your real Meerkats workspace through the crm connector: stages, contacts, event timelines and the approvals inbox. Reads are live; writes ask first.</p></div>
    ${L.status === "ready" ? `<div class="flex items-center gap-2"><select class="select input-quiet h-8 w-56 text-ui" data-change="lv-ws" aria-label="Workspace">${L.workspaces.map((w) => `<option value="${esc(w.workspace_id)}" ${w.workspace_id === L.ws ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select>
      <button class="btn btn-secondary btn-sm" data-action="lv-refresh">${I("refresh", "size-3.5")}Refresh</button></div>` : ""}</div>`;
  if (L.status === "idle" || L.status === "loading" || L.status === "error") return `${head}<div class="empty">
    <span class="grid size-10 place-items-center rounded-pill border border-line bg-surface text-brand">${I("plug", "size-5")}</span>
    <p class="text-body font-medium">${L.status === "loading" ? "Connecting to Meerkats…" : L.status === "error" ? "Couldn't reach Meerkats" : "Connect your Meerkats workspace"}</p>
    <p class="t-help max-w-md">${esc(L.status === "error" ? L.error : "Uses the crm connector on your claude.ai account. Your token never reaches this page.")}</p>
    <button class="btn btn-primary mt-2" data-action="lv-connect" ${L.status === "loading" ? "disabled" : ""}>${L.status === "error" ? "Try again" : "Connect"}</button></div>`;
  const by = L.stats?.by_stage || {};
  const kindTone = { open: "info", booked: "pending", won: "success", lost: "danger" };
  return `${head}
  <div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
    <div class="card"><p class="stat-label">Contacts</p><p class="stat-value">${(L.stats?.total ?? L.total).toLocaleString("en-IN")}</p></div>
    <div class="card"><p class="stat-label">Events recorded</p><p class="stat-value">${(L.stats?.total_events ?? 0).toLocaleString("en-IN")}</p></div>
    <div class="card"><p class="stat-label">High risk</p><p class="stat-value">${L.stats?.high_risk_count ?? 0}</p></div>
    <div class="card"><p class="stat-label">Pending approvals</p><p class="stat-value">${L.inbox.length}</p></div></div>
  <div class="card mb-4"><div class="card-header"><span class="card-title">Pipeline stages</span><span class="t-help">from crm_lead_stages_list · counts from crm_lead_stats</span></div>
    <div class="flex flex-wrap gap-2"><button class="tag ${!L.stage ? "border-fg font-medium" : ""}" data-action="lv-stage" data-id="">All</button>
    ${L.stages.map((s) => `<button class="tag ${L.stage === s.slug ? "border-fg font-medium" : ""}" data-action="lv-stage" data-id="${esc(s.slug)}"><span class="size-2 rounded-pill" style="background:${/^#[0-9a-f]{3,8}$/i.test(s.color) ? s.color : "#a3a3a3"}"></span>${esc(s.name)} <span class="text-fg-subtle tabular-nums">${by[s.slug] ?? 0}</span></button>`).join("")}</div>
    <p class="mt-3 text-label text-fg-muted">Stage kinds: ${["open", "booked", "won", "lost"].map((k) => `<span class="status status-${kindTone[k]} ml-1">${k}</span>`).join("")}</p></div>
  <div class="grid gap-4 xl:grid-cols-[1fr_360px]">
    <div><div class="mb-3 flex items-center gap-2"><form class="input-group h-8 w-72" data-submit="lv-search">${I("search", "size-3.5 text-fg-subtle")}<input name="q" value="${esc(L.search)}" placeholder="Search contacts" aria-label="Search contacts"></form><span class="t-help">${L.total.toLocaleString("en-IN")} match</span></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Contact</th><th>Stage</th><th>Source</th><th class="num">Risk</th><th>Last activity</th></tr></thead><tbody>
      ${L.leads.map((r) => `<tr class="cursor-pointer" data-action="lv-lead" data-id="${esc(r.id)}"><td><p class="font-medium text-fg">${esc(r.full_name || "Unnamed")}</p><p class="text-label text-fg-subtle">${esc(r.assigned_to ? "Assigned" : "Unassigned")}</p></td>
        <td><span class="tag">${esc(L.stages.find((s) => s.slug === r.funnel_stage)?.name || r.funnel_stage || "—")}</span></td><td class="text-fg-muted">${esc(r.lead_source || "—")}</td>
        <td class="num">${esc(r.risk_score ?? "—")}</td><td class="text-fg-muted">${r.last_activity_at ? ago(r.last_activity_at) : "—"}</td></tr>`).join("") || `<tr><td colspan="5" class="text-center text-fg-subtle">No contacts.</td></tr>`}</tbody></table></div></div>
    <div class="space-y-4">
      <div class="card"><div class="card-header"><span class="card-title">Approvals inbox</span><span class="count">${L.inbox.length}</span></div>
        ${L.inbox.length ? `<ul class="space-y-3">${L.inbox.map((a) => `<li class="rounded-btn border border-line p-3"><p class="text-body font-medium">${esc(a.title || a.action_type || a.type || "Staged action")}</p><p class="text-label text-fg-muted">${esc(a.summary || a.reason || a.description || "")}</p>
          <div class="mt-2 flex justify-end gap-2"><button class="btn btn-secondary btn-sm" data-action="lv-reject" data-id="${esc(a.id)}">Reject</button><button class="btn btn-primary btn-sm" data-action="lv-approve" data-id="${esc(a.id)}">Approve</button></div></li>`).join("")}</ul>`
          : '<p class="t-help">Nothing staged in this workspace.</p>'}</div>
      <form class="card" data-submit="lv-ask"><p class="card-title">Ask the workspace knowledge</p><textarea name="q" class="textarea input-quiet mt-3 min-h-16" placeholder="e.g. What is our refund policy?" aria-label="Question"></textarea>
        <button class="btn btn-primary btn-sm mt-2" ${L.asking ? "disabled" : ""}>${L.asking ? "Asking…" : "Ask"}</button>
        ${L.answer ? `<div class="mt-3 whitespace-pre-line rounded-btn bg-surface-muted p-3 text-body text-fg-2">${esc(L.answer)}</div>` : ""}</form>
    </div></div>`;
}

async function openLead(id) {
  const r = L.leads.find((x) => x.id === id);
  openSheet(`<div class="flex items-center justify-between border-b border-line px-5 py-4"><div><p class="text-subheading">${esc(r?.full_name || "Contact")}</p><p class="t-help">Event timeline from crm_lead_timeline</p></div><button class="btn btn-quiet btn-sm btn-icon" data-action="close-overlay" aria-label="Close">${I("x")}</button></div>
    <div class="flex-1 overflow-auto px-5 py-4" id="lv-tl"><p class="t-help">Loading…</p></div>
    <div class="border-t border-line bg-surface-muted px-5 py-3"><label class="label" for="lv-move">Move to stage</label><div class="flex gap-2"><select id="lv-move" class="select">${L.stages.map((s) => `<option value="${esc(s.slug)}" ${r?.funnel_stage === s.slug ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
      <button class="btn btn-primary" data-action="lv-setstage" data-id="${esc(id)}">Move</button></div></div>`);
  try {
    const ev = await live.timeline(L.ws, id);
    const box = document.getElementById("lv-tl"); if (!box) return;
    box.innerHTML = ev.length ? `<div class="timeline">${ev.map((e) => `<div class="relative"><span class="timeline-dot">${I("activity")}</span><div class="flex items-start justify-between gap-3"><div class="min-w-0"><p class="text-body text-fg-2"></p><p class="text-caption text-fg-subtle"></p></div><span class="shrink-0 text-caption text-fg-subtle">${ago(e.occurred_at)}</span></div></div>`).join("")}</div>` : '<p class="t-help">No events.</p>';
    box.querySelectorAll(".timeline > div").forEach((row, i) => { const e = ev[i]; row.querySelector("p").textContent = e.event_type; row.querySelectorAll("p")[1].textContent = `${e.event_category || ""} · ${e.source || ""}${e.metadata?.reason ? ` · ${e.metadata.reason}` : ""}`; });
  } catch (e) { const box = document.getElementById("lv-tl"); if (box) box.textContent = errText(e); }
}

function confirmWrite(title, body, run) {
  openModal(`${modalHead(title)}<div class="modal-body"><p class="text-body"></p><p class="help">This changes your real Meerkats workspace.</p></div>
    <div class="modal-foot"><button class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary" id="lv-confirm">Confirm</button></div>`);
  document.querySelector(".modal .modal-body p").textContent = body;
  document.getElementById("lv-confirm").onclick = async () => { closeOverlay(); try { await run(); toast("Done in Meerkats"); await loadWs(); } catch (e) { toast(errText(e), "danger"); } rr(); };
}

export const actions = {
  "lv-connect": () => connect(),
  "lv-refresh": async () => { try { await loadWs(); toast("Refreshed"); } catch (e) { toast(errText(e), "danger"); } rr(); },
  "lv-stage": async (el) => { L.stage = el.dataset.id; try { await loadLeads(); } catch (e) { toast(errText(e), "danger"); } rr(); },
  "lv-lead": (el) => openLead(el.dataset.id),
  "lv-setstage": (el) => { const to = document.getElementById("lv-move").value; const name = L.stages.find((s) => s.slug === to)?.name || to; confirmWrite("Move contact", `Move this contact to ${name}?`, () => live.setStage(L.ws, el.dataset.id, to)); },
  "lv-approve": (el) => confirmWrite("Approve staged action", "Approving runs the action in Meerkats.", () => live.approve(L.ws, el.dataset.id)),
  "lv-reject": (el) => confirmWrite("Reject staged action", "The action will not run.", () => live.reject(L.ws, el.dataset.id, "Rejected from Field CRM")),
};
export const changes = { "lv-ws": async (v) => { L.ws = v; L.stage = ""; try { await loadWs(); } catch (e) { toast(errText(e), "danger"); } rr(); } };
export const submits = {
  "lv-search": async (f) => { L.search = f.q; try { await loadLeads(); } catch (e) { toast(errText(e), "danger"); } rr(); },
  "lv-ask": async (f) => {
    if (!f.q.trim()) return; L.asking = true; rr();
    try { const r = await live.knowledge(L.ws, f.q.trim()); L.answer = typeof r === "string" ? r : r?.answer || JSON.stringify(r); }
    catch (e) { L.answer = `Knowledge isn't reachable for this workspace yet (${errText(e)}).`; }
    L.asking = false; rr();
  },
};
