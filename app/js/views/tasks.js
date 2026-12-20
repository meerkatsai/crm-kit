import * as st from "../store.js";
import { esc, I, relDay, avatar, statusChip, openModal, modalHead, closeOverlay, toast } from "../ui.js";

let view = "focus";
const VIEWS = [["focus", "Focus"], ["overdue", "Overdue"], ["upcoming", "Upcoming"], ["review", "Needs review"], ["done", "Completed"]];
const SRC = { rep: "You", visit: "Visit", agent: "AI agent", automation: "Stage gate", voice: "Voice" };

export function render() {
  const s = st.state(), t = st.today();
  const all = st.scope(s.tasks);
  const open = all.filter((x) => x.status === "open");
  const sets = {
    focus: open.filter((x) => x.due <= t || x.priority === "high"),
    overdue: open.filter((x) => x.due < t),
    upcoming: open.filter((x) => x.due > t),
    review: open.filter((x) => x.needsReview),
    done: all.filter((x) => x.status === "done"),
  };
  const rows = [...sets[view]].sort((a, b) => a.due.localeCompare(b.due));
  return `
  <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div><h1 class="t-h3">Action items</h1><p class="t-help mt-1 text-body"><span class="text-danger-ink">${sets.overdue.length} overdue</span> · ${open.filter((x) => x.due === t).length} due today · ${sets.upcoming.length} upcoming</p></div>
    <button class="btn btn-cta" data-action="new-task">${I("plus")}New task</button></div>
  <div class="tabs mb-4 overflow-x-auto scroll-thin" role="tablist">${VIEWS.map(([k, l]) => `<button class="tab ${view === k ? "tab-active" : ""}" role="tab" aria-selected="${view === k}" data-action="task-view" data-id="${k}">${l} <span class="count">${sets[k].length}</span></button>`).join("")}</div>
  ${rows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th class="w-10"></th><th>Action item</th><th>Deal</th><th>Priority</th><th>Source</th>${st.isManager() ? "<th>Owner</th>" : ""}<th>Due</th></tr></thead><tbody>
    ${rows.map((x) => { const d = x.dealId && st.deal(x.dealId); return `<tr><td><input type="checkbox" class="checkbox" ${x.status === "done" ? "checked" : ""} data-action="toggle-task" data-id="${x.id}" aria-label="Done"></td>
      <td class="whitespace-normal"><p class="${x.status === "done" ? "text-fg-subtle line-through" : "font-medium text-fg"}">${esc(x.title)}</p>
        ${x.needsReview ? `<div class="mt-1 flex items-center gap-2">${statusChip("violet", "Suggested by AI")}<button class="btn btn-quiet btn-sm" data-action="accept-task" data-id="${x.id}">Keep</button><button class="btn btn-quiet btn-sm" data-action="toggle-task" data-id="${x.id}">Dismiss</button></div>` : ""}</td>
      <td>${d ? `<a class="link" href="#deal-${d.id}">${esc(st.account(d.accountId).name)}</a>` : '<span class="text-fg-subtle">—</span>'}</td>
      <td>${statusChip(x.priority === "high" ? "danger" : x.priority === "medium" ? "pending" : "neutral", x.priority)}</td>
      <td class="text-fg-muted">${esc(SRC[x.source] || x.source)}</td>${st.isManager() ? `<td>${avatar(st.user(x.ownerId).name)}</td>` : ""}
      <td class="${x.status === "open" && x.due < t ? "font-medium text-danger-ink" : ""}">${relDay(x.due)}</td></tr>`; }).join("")}
  </tbody></table></div>` : `<div class="empty"><span class="grid size-10 place-items-center rounded-pill border border-line bg-surface text-fg-subtle">${I("checksq", "size-5")}</span><p class="text-body font-medium">Nothing here</p><p class="t-help">Tasks from visits, stage gates and AI suggestions land here.</p></div>`}`;
}

export const actions = {
  "task-view": (el) => { view = el.dataset.id; return true; },
  "toggle-task": (el) => st.toggleTask(el.dataset.id),
  "accept-task": (el) => { st.acceptTask(el.dataset.id); toast("Kept"); },
  "new-task": () => {
    const deals = st.scope(st.state().deals).filter((d) => !["won", "lost"].includes(d.stage));
    openModal(`${modalHead("New task")}<form class="modal-body grid gap-4 sm:grid-cols-2" data-submit="new-task">
      <div class="sm:col-span-2"><label class="label" for="nt-t">Task</label><input id="nt-t" name="title" class="input" required placeholder="Verb first: Send, Call, Book…"></div>
      <div><label class="label" for="nt-d">Deal</label><select id="nt-d" name="dealId" class="select"><option value="">None</option>${deals.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join("")}</select></div>
      <div><label class="label" for="nt-due">Due</label><input id="nt-due" name="due" type="date" class="input" value="${st.today()}"></div>
      <div><label class="label" for="nt-p">Priority</label><select id="nt-p" name="priority" class="select"><option>high</option><option selected>medium</option><option>low</option></select></div>
      <div class="modal-foot -mx-5 -mb-4 sm:col-span-2"><button type="button" class="btn btn-secondary" data-action="close-overlay">Cancel</button><button class="btn btn-primary">Add task</button></div></form>`);
  },
};
export const submits = { "new-task": (f) => { st.addTask({ title: f.title, dealId: f.dealId || null, due: f.due, priority: f.priority }); closeOverlay(); toast("Task added"); } };
