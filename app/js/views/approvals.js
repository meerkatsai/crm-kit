import * as st from "../store.js";
import { esc, I, ago, inr, fmtDate, statusChip, toast, openModal, modalHead, closeOverlay } from "../ui.js";

let queue = "mine", showDone = false;
const TYPE = { email: ["mail", "Email draft"], quote_discount: ["file", "Discount approval"], field_update: ["refresh", "Field update"], stakeholder: ["users", "Buying committee"],
  stage_change: ["kanban", "Stage change"], tasks: ["checksq", "Tasks"], commitments: ["flag", "Customer promises"], export: ["file", "Contact export"] };

function preview(a) {
  const p = a.payload, d = a.dealId && st.deal(a.dealId);
  if (a.type === "email") return `<div class="rounded-btn border border-line bg-surface p-3"><p class="text-label text-fg-subtle">To ${esc(p.to)}</p><p class="mt-1 text-body font-medium">${esc(p.subject)}</p><p class="mt-2 whitespace-pre-line text-body text-fg-2">${esc(p.body)}</p></div>`;
  if (a.type === "quote_discount" && d) { const q = d.quotes.find((x) => x.id === p.quoteId); return `<p class="text-body">Quote v${q?.version ?? "?"} at <b class="font-semibold">${p.discount}%</b> off · ${inr(st.quoteValue(d, { discount: p.discount }))} (list ${inr(st.quoteValue(d, { discount: 0 }))})</p>`; }
  if (a.type === "field_update") return `<p class="text-body">${p.field === "closeDate" ? "Close date" : esc(p.field)}: <span class="line-through text-fg-subtle">${esc(fmtDate(p.from))}</span> → <b class="font-semibold">${esc(fmtDate(p.to))}</b></p>${p.quote ? `<p class="mt-1 text-label text-fg-muted">“${esc(p.quote)}”</p>` : ""}`;
  if (a.type === "stakeholder") return `<p class="text-body">${esc(st.contact(p.contactId)?.name)} → ${esc(st.ROLE_LABEL[p.role] || p.role)}</p>`;
  if (a.type === "stage_change" && d) { const miss = st.gateCheck(d, p.to); return `<p class="text-body">${esc(st.stage(d.stage).name)} → <b class="font-semibold">${esc(st.stage(p.to)?.name)}</b></p>${miss.length ? `<p class="mt-1 text-label text-pending-ink">${I("lock", "inline size-3")} Gate still needs: ${esc(miss.map((m) => m.label).join("; "))}</p>` : ""}`; }
  if (a.type === "export") return `<p class="text-body">${p.ids.length} contacts · ${esc(p.label)} · requested by ${esc(st.user(p.by)?.name)}</p>`;
  if (a.type === "tasks") return `<ul class="space-y-1">${p.tasks.map((t) => `<li class="text-body">• ${esc(t.title)} <span class="text-fg-subtle">· ${fmtDate(t.due)}</span></li>`).join("")}</ul>`;
  if (a.type === "commitments") return `<ul class="space-y-1">${p.items.map((c) => `<li class="text-body">• ${esc(c.text)} <span class="text-fg-subtle">· ${fmtDate(c.due)}</span></li>`).join("")}</ul>`;
  return "";
}

export function render() {
  const s = st.state();
  const approver = st.allowed("admin.approve");
  const mineReq = (a) => st.deal(a.dealId)?.ownerId === s.me || a.payload?.by === s.me || (a.type === "email" && a.queue === "org" && !a.dealId && st.contact(a.payload.contactId)?.ownerId === s.me);
  const visible = s.approvals.filter((a) => (a.queue === "org" ? approver || mineReq(a) : st.isManager() || !a.dealId || st.deal(a.dealId)?.ownerId === s.me));
  const mine = visible.filter((a) => a.queue === "mine"), org = visible.filter((a) => a.queue === "org");
  const list = (queue === "mine" ? mine : org).filter((a) => (showDone ? a.status !== "pending" : a.status === "pending"));
  const canDecide = (a) => a.queue === "mine" || approver;
  return `
  <div class="mb-5"><h1 class="t-h3">Human Command</h1><p class="t-help mt-1 text-body">What the agents want to do. Nothing reaches a customer or changes a deal until someone says yes.</p></div>
  <div class="mb-4 flex flex-wrap items-center gap-2">
    <div class="segmented"><button class="segment ${queue === "mine" ? "segment-active" : ""}" data-action="ap-queue" data-id="mine">My queue <span class="count">${mine.filter((a) => a.status === "pending").length}</span></button>
      <button class="segment ${queue === "org" ? "segment-active" : ""}" data-action="ap-queue" data-id="org">Manager approvals <span class="count">${org.filter((a) => a.status === "pending").length}</span></button></div>
    <label class="ml-auto flex items-center gap-2 text-body text-fg-muted"><input type="checkbox" class="checkbox" ${showDone ? "checked" : ""} data-action="ap-done"> Show decided</label></div>
  ${list.length ? `<div class="space-y-3">${list.map((a) => { const d = a.dealId && st.deal(a.dealId); const [ic, lbl] = TYPE[a.type] || ["sparkles", a.type]; return `
    <article class="card">
      <div class="flex flex-wrap items-start justify-between gap-2"><div class="flex items-start gap-3"><span class="grid size-8 shrink-0 place-items-center rounded-btn border border-line bg-surface-muted text-fg-3">${I(ic)}</span>
        <div><p class="text-body font-medium">${esc(a.title)}</p><p class="text-label text-fg-muted">${esc(lbl)}${d ? ` · <a class="link" href="#deal-${d.id}">${esc(d.name)}</a>` : ""}</p></div></div>
        <div class="flex items-center gap-2 text-label text-fg-subtle">${esc(a.agent)} · ${Math.round((a.confidence || 0) * 100)}% · ${ago(a.createdAt)}</div></div>
      <p class="mt-2 text-label text-fg-muted">${esc(a.reason || "")}</p>
      <div class="mt-3">${preview(a)}</div>
      ${a.blocked ? `<p class="mt-2 text-label text-pending-ink">Approved, but the stage gate blocked it: ${esc(a.blocked.join("; "))}</p>` : ""}
      ${a.status === "pending" ? (canDecide(a) ? `<div class="mt-4 flex flex-wrap justify-end gap-2"><button class="btn btn-secondary btn-sm" data-action="ap-reject" data-id="${a.id}">Reject</button>
        ${a.type === "email" ? `<button class="btn btn-secondary btn-sm" data-action="ap-edit" data-id="${a.id}">Edit</button>` : ""}
        <button class="btn btn-primary btn-sm" data-action="ap-approve" data-id="${a.id}">${a.type === "email" ? "Approve & send" : "Approve"}</button></div>`
        : `<p class="mt-4 text-right text-label text-fg-subtle">${I("lock", "inline size-3")} Waiting for a manager</p>`)
      : `<div class="mt-3">${statusChip(a.status === "approved" ? "success" : "neutral", `${a.status} ${ago(a.decidedAt)}${a.decidedBy ? ` by ${st.user(a.decidedBy)?.name}` : ""}`)}</div>`}
    </article>`; }).join("")}</div>`
  : `<div class="empty"><span class="grid size-10 place-items-center rounded-pill border border-line bg-surface text-fg-subtle">${I("shield", "size-5")}</span><p class="text-body font-medium">You're all caught up</p><p class="t-help">When an agent needs a yes from you, it shows up here.</p></div>`}`;
}

export const actions = {
  "ap-queue": (el) => { queue = el.dataset.id; return true; },
  "ap-done": (el) => { showDone = el.checked; return true; },
  "ap-approve": (el) => { const r = st.approve(el.dataset.id); toast(r?.ok === false ? "Approved, but the stage gate blocked it" : "Approved", r?.ok === false ? "pending" : "success"); },
  "ap-reject": (el) => { st.reject(el.dataset.id); toast("Rejected. The action did not run.", "info"); },
  "ap-edit": (el) => {
    const a = st.state().approvals.find((x) => x.id === el.dataset.id);
    openModal(`${modalHead("Edit before sending")}<form class="modal-body space-y-3" data-submit="ap-edit" data-id="${a.id}">
      <div><label class="label" for="ae-s">Subject</label><input id="ae-s" name="subject" class="input" value="${esc(a.payload.subject)}"></div>
      <div><label class="label" for="ae-b">Message</label><textarea id="ae-b" name="body" class="textarea min-h-56">${esc(a.payload.body)}</textarea></div>
      <div class="modal-foot -mx-5 -mb-4"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">Approve & send edited</button></div></form>`, { wide: true });
  },
};
export const submits = { "ap-edit": (f, el) => { st.approve(el.dataset.id, { subject: f.subject, body: f.body }); closeOverlay(); toast("Sent with your edits"); } };
