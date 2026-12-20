import * as st from "../store.js";
import { esc, I, inr, inrShort, fmtDate, avatar, statusChip, openModal, modalHead, closeOverlay, toast } from "../ui.js";

let view = "board", q = "", owner = "all";
const days = (iso) => Math.floor((Date.now() - Date.parse(iso)) / 864e5);

function filtered() {
  let ds = st.scope(st.state().deals);
  if (owner !== "all") ds = ds.filter((d) => d.ownerId === owner);
  if (q) ds = ds.filter((d) => (d.name + st.account(d.accountId).name).toLowerCase().includes(q.toLowerCase()));
  return ds;
}

function card(d) {
  const h = st.health(d), a = st.account(d.accountId);
  const nxt = st.STAGES[st.stageIndex(d.stage) + 1];
  const missing = nxt && nxt.kind === "open" ? st.gateCheck(d, nxt.id) : [];
  return `<article class="kanban-card" draggable="true" data-drag="${d.id}" data-action="open-deal" data-id="${d.id}" tabindex="0" aria-label="${esc(d.name)}">
    <div class="flex items-start justify-between gap-2"><p class="text-body font-medium leading-snug">${esc(a.name)}</p>${avatar(st.user(d.ownerId).name)}</div>
    <p class="mt-0.5 line-clamp-2 text-label text-fg-subtle">${esc(d.name.split(": ")[1] || d.name)}</p>
    <div class="mt-3 flex items-center justify-between"><span class="text-body font-semibold tabular-nums">${inrShort(st.dealValue(d))}</span>${statusChip(h.tone, `${h.score} · ${h.label}`)}</div>
    <div class="mt-2 flex items-center justify-between border-t border-line pt-2 text-label text-fg-muted">
      <span>${days(d.stageEnteredAt)}d in stage</span>
      ${missing.length ? `<span class="flex items-center gap-1 text-pending-ink" title="${esc(missing.map((m) => m.label).join("; "))}">${I("lock", "size-3")}${missing.length} to unlock</span>` : nxt && nxt.kind === "open" ? `<span class="flex items-center gap-1 text-success-ink">${I("check", "size-3")}Ready</span>` : ""}
    </div>
  </article>`;
}

export function render() {
  const s = st.state(), ds = filtered();
  const open = ds.filter((d) => !["won", "lost"].includes(d.stage));
  const won = ds.filter((d) => d.stage === "won").length, lost = ds.filter((d) => d.stage === "lost").length;
  const cols = st.STAGES.filter((x) => x.id !== "lost");
  const ownerSel = st.isManager() ? `<select class="select input-quiet h-8 w-40 text-ui" data-change="pipe-owner" aria-label="Owner"><option value="all">All reps</option>${s.users.filter((u) => u.role === "rep").map((u) => `<option value="${u.id}" ${owner === u.id ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select>` : "";
  return `
  <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div><h1 class="t-h3">Pipeline</h1><p class="t-help mt-1 text-body">Stages are gated: a deal moves only when the entry criteria are met.</p></div>
    <button class="btn btn-cta" data-action="new-deal">${I("plus")}New deal</button>
  </div>
  <div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
    <div class="card"><p class="stat-label">Open pipeline</p><p class="stat-value">${inrShort(open.reduce((a, d) => a + st.dealValue(d), 0))}</p></div>
    <div class="card"><p class="stat-label">Weighted</p><p class="stat-value">${inrShort(open.reduce((a, d) => a + st.dealValue(d) * st.stage(d.stage).prob / 100, 0))}</p></div>
    <div class="card"><p class="stat-label">Open deals</p><p class="stat-value">${open.length}</p></div>
    <div class="card"><p class="stat-label">Win rate</p><p class="stat-value">${won + lost ? Math.round((won / (won + lost)) * 100) : 0}%</p><p class="t-help mt-1">${won} won · ${lost} lost</p></div>
  </div>
  <div class="mb-4 flex flex-wrap items-center gap-2">
    <div class="input-group h-8 w-64">${I("search", "size-3.5 text-fg-subtle")}<input data-input="pipe-q" value="${esc(q)}" placeholder="Search deals or accounts" aria-label="Search deals"></div>
    ${ownerSel}
    <div class="ml-auto segmented"><button class="segment ${view === "board" ? "segment-active" : ""}" data-action="pipe-view" data-id="board">Board</button><button class="segment ${view === "list" ? "segment-active" : ""}" data-action="pipe-view" data-id="list">List</button></div>
  </div>
  ${view === "board" ? `<div class="kanban scroll-thin">${cols.map((c) => {
    const items = ds.filter((d) => d.stage === c.id);
    return `<section class="kanban-col" data-drop="${c.id}" aria-label="${esc(c.name)}">
      <div class="kanban-head"><span>${esc(c.name)} <span class="count ml-1">${items.length}</span></span><span class="text-caption text-fg-subtle tabular-nums">${inrShort(items.reduce((a, d) => a + st.dealValue(d), 0))}</span></div>
      ${items.map(card).join("") || `<div class="rounded-card border border-dashed border-line-strong p-4 text-center text-label text-fg-subtle">Drop a deal here</div>`}
    </section>`;
  }).join("")}</div>`
  : `<div class="table-wrap"><table class="table"><thead><tr><th>Deal</th><th>Stage</th><th>Health</th><th class="num">Value</th><th>Close</th><th>Owner</th></tr></thead><tbody>
    ${ds.map((d) => { const h = st.health(d); return `<tr class="cursor-pointer" data-action="open-deal" data-id="${d.id}"><td><p class="font-medium text-fg">${esc(st.account(d.accountId).name)}</p><p class="text-label text-fg-subtle">${esc(d.name.split(": ")[1] || d.name)}</p></td>
      <td><span class="tag">${esc(st.stage(d.stage).name)}</span></td><td>${statusChip(h.tone, `${h.score} · ${h.label}`)}</td><td class="num font-medium text-fg">${inr(st.dealValue(d))}</td><td>${fmtDate(d.closeDate)}</td><td>${avatar(st.user(d.ownerId).name)}</td></tr>`; }).join("")}
  </tbody></table></div>`}`;
}

export function moveModal(dealId) {
  const d = st.deal(dealId);
  openModal(`${modalHead("Move deal", d.name)}<div class="modal-body space-y-2">
    ${st.STAGES.map((s) => {
      const miss = st.gateCheck(d, s.id); const cur = s.id === d.stage;
      return `<button class="flex w-full items-start gap-3 rounded-btn border ${cur ? "border-fg" : "border-line"} p-3 text-left hover:bg-surface-muted" data-action="do-move" data-id="${d.id}" data-stage="${s.id}" ${cur ? "disabled" : ""}>
        <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-pill ${cur ? "bg-ink text-white" : miss.length ? "bg-pending-tint text-pending-ink" : "bg-success-tint text-success-ink"}">${I(cur ? "check" : miss.length ? "lock" : "check", "size-3")}</span>
        <span class="min-w-0"><span class="block text-body font-medium">${esc(s.name)}${cur ? " (current)" : ""}</span>
        ${miss.length ? `<span class="block text-label text-fg-muted">Needs: ${esc(miss.map((m) => m.label).join("; "))}</span>` : ""}</span></button>`;
    }).join("")}</div>`);
}

export function blockedModal(dealId, to, missing) {
  const d = st.deal(dealId);
  openModal(`${modalHead(`Can't move to ${st.stage(to).name} yet`, d.name)}
    <div class="modal-body"><p class="t-help mb-3 text-body">The stage gate needs these first. The attempt is logged on the deal's timeline.</p>
    <ul class="space-y-2">${missing.map((m) => `<li class="flex items-start gap-2 text-body">${I("lock", "size-4 mt-0.5 text-pending-ink shrink-0")}<span><span class="font-medium">${esc(m.label)}</span><span class="block text-label text-fg-subtle">${esc(m.stage)} gate · fix: ${esc(m.fix)}</span></span></li>`).join("")}</ul></div>
    <div class="modal-foot">${st.isManager() ? `<button class="btn btn-danger" data-action="force-move" data-id="${dealId}" data-stage="${to}">Override as manager</button>` : ""}
      <button class="btn btn-secondary" data-action="close-overlay">Close</button>${st.state().automations.gate_tasks.on ? `<button class="btn btn-primary" data-action="fix-tasks" data-id="${dealId}" data-stage="${to}">Create ${missing.length} task${missing.length > 1 ? "s" : ""}</button>` : ""}</div>`);
}

export function tryMove(dealId, to) {
  const r = st.moveStage(dealId, to);
  if (r.ok) { closeOverlay(); toast(`Moved to ${st.stage(to).name}`); }
  else blockedModal(dealId, to, r.missing);
}

export function newDealModal() {
  const s = st.state();
  openModal(`${modalHead("New deal")}<form class="modal-body grid gap-4 sm:grid-cols-2" data-submit="create-deal">
    <div class="sm:col-span-2"><label class="label" for="nd-acc">Account</label><select id="nd-acc" name="accountId" class="select">${s.accounts.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></div>
    <div class="sm:col-span-2"><label class="label" for="nd-name">What are they buying?</label><input id="nd-name" name="name" class="input" required placeholder="e.g. Line 3 conveyor upgrade"></div>
    ${s.products.length ? `<div><label class="label" for="nd-sku">First product</label><select id="nd-sku" name="sku" class="select">${s.products.map((p) => `<option value="${p.sku}">${esc(p.name)}</option>`).join("")}</select></div>`
      : `<div><label class="label" for="nd-val">Expected value</label><input id="nd-val" name="value" type="number" min="0" class="input" placeholder="0"></div>`}
    <div><label class="label" for="nd-close">Expected close</label><input id="nd-close" name="close" type="date" class="input" required value="${new Date(Date.now() + 60 * 864e5).toLocaleDateString("en-CA")}"></div>
    <div class="modal-foot -mx-5 -mb-4 sm:col-span-2"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">Create deal</button></div></form>`);
}
export function createDeal(f) {
  const s = st.state(); const a = st.account(f.accountId); const p = s.products.find((x) => x.sku === f.sku);
  if (!a) return toast("Add an account first (Accounts → New account)", "danger");
  const lines = p ? [{ sku: p.sku, name: p.name, qty: 1, price: p.price, discount: 0 }] : +f.value > 0 ? [{ sku: "", name: "Deal value", qty: 1, price: +f.value, discount: 0 }] : [];
  const d = { id: st.uid("d_"), name: `${a.name}: ${f.name}`, accountId: a.id, siteId: a.sites[0]?.id || null, ownerId: s.me, stage: "discovery", stageEnteredAt: st.nowIso(), closeDate: f.close,
    competitor: null, nextStep: "", lines, stakeholders: [], specs: [], trials: [], plan: [], quotes: [], commitments: [], memory: [], order: null, aiRead: null };
  st.addDeal(d);
  closeOverlay(); location.hash = `deal-${d.id}`;
}

export const actions = {
  "pipe-view": (el) => { view = el.dataset.id; return true; },
  "new-deal": () => newDealModal(),
  "do-move": (el) => tryMove(el.dataset.id, el.dataset.stage),
  "force-move": (el) => { st.moveStage(el.dataset.id, el.dataset.stage, { force: true, source: "rep" }); closeOverlay(); toast("Moved with manager override"); },
  "fix-tasks": (el) => { const d = st.deal(el.dataset.id); st.createFixTasks(d.id, st.gateCheck(d, el.dataset.stage)); closeOverlay(); toast("Tasks created"); },
};
export const submits = { "create-deal": (f) => createDeal(f) };
export const inputs = { "pipe-q": (v) => { q = v; } };
export const changes = { "pipe-owner": (v) => { owner = v; } };
