import * as st from "../store.js";
import { esc, I, inrShort, fmtTime, relDay, avatar, statusChip } from "../ui.js";

export function visitRow(v, compact = false) {
  const a = st.account(v.accountId), s = st.site(v.accountId, v.siteId), d = v.dealId && st.deal(v.dealId);
  const state = v.status === "done" ? statusChip("success", "Done") : v.status === "checked_in" ? statusChip("info", "On site") : statusChip("neutral", "Planned");
  const btn = v.status === "planned" ? `<button class="btn btn-primary btn-sm" data-action="check-in" data-id="${v.id}">${I("pin", "size-3.5")}Check in</button>`
    : v.status === "checked_in" ? `<button class="btn btn-cta btn-sm" data-action="open-debrief" data-id="${v.id}">${I("mic", "size-3.5")}Check out & debrief</button>`
    : `<button class="btn btn-secondary btn-sm" data-action="open-debrief" data-id="${v.id}">View notes</button>`;
  return `<li class="flex flex-wrap items-center gap-3 py-3">
    <div class="w-20 shrink-0 whitespace-nowrap text-body font-semibold tabular-nums">${fmtTime(v.start)}</div>
    <div class="min-w-[11rem] flex-1">
      <p class="truncate text-body font-medium">${esc(a.name)} <span class="font-normal text-fg-subtle">· ${esc(s?.name || "")}, ${esc(s?.city || "")}</span></p>
      <p class="truncate text-label text-fg-muted">${esc(v.purpose)}${d && !compact ? ` · <a class="link" href="#deal-${d.id}">${esc(d.name.split(": ")[1] || d.name)}</a>` : ""}</p>
    </div>
    <div class="ml-auto flex items-center gap-2">${state}${btn}</div>
  </li>`;
}

export function render() {
  const s = st.state(), t = st.today(), meU = st.me();
  const visits = st.scope(s.visits).filter((v) => v.start.slice(0, 10) === t).sort((a, b) => a.start.localeCompare(b.start));
  const tasks = st.scope(s.tasks).filter((x) => x.status === "open" && x.due <= t).sort((a, b) => a.due.localeCompare(b.due));
  const deals = st.scope(s.deals).filter((d) => !["won", "lost"].includes(d.stage));
  const attention = deals.map((d) => ({ d, h: st.health(d) })).filter((x) => x.h.score < 70).sort((a, b) => a.h.score - b.h.score);
  const pending = s.approvals.filter((a) => a.status === "pending" && (a.queue === "mine" ? st.scope([st.deal(a.dealId) || { ownerId: s.me }]).length : st.isManager()));
  const weighted = deals.reduce((sum, d) => sum + st.dealValue(d) * st.stage(d.stage).prob / 100, 0);
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const team = st.isManager() ? `
    <div class="card mt-4">
      <div class="card-header"><span class="card-title">Team today</span><span class="t-help">${s.users.filter((u) => u.role === "rep").length} reps</span></div>
      <div class="overflow-x-auto"><table class="table">
        <thead><tr><th>Rep</th><th class="num">Visits today</th><th class="num">Overdue tasks</th><th class="num">Open pipeline</th><th>At risk</th></tr></thead>
        <tbody>${s.users.filter((u) => u.role === "rep").map((u) => {
          const ud = s.deals.filter((d) => d.ownerId === u.id && !["won", "lost"].includes(d.stage));
          const risk = ud.filter((d) => st.health(d).tone === "danger");
          return `<tr><td><div class="flex items-center gap-2">${avatar(u.name)}<span>${esc(u.name)}</span><span class="t-help">${esc(u.region)}</span></div></td>
            <td class="num">${s.visits.filter((v) => v.ownerId === u.id && v.start.slice(0, 10) === t).length}</td>
            <td class="num">${s.tasks.filter((x) => x.ownerId === u.id && x.status === "open" && x.due < t).length}</td>
            <td class="num">${inrShort(ud.reduce((a, d) => a + st.dealValue(d), 0))}</td>
            <td>${risk.length ? risk.map((d) => `<a class="link" href="#deal-${d.id}">${esc(st.account(d.accountId).name)}</a>`).join(", ") : '<span class="text-fg-subtle">None</span>'}</td></tr>`;
        }).join("")}</tbody></table></div>
    </div>` : "";

  return `
  <div class="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div><p class="t-overline">${new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</p>
      <h1 class="t-h3 mt-1">${greet}, ${esc(meU.name.split(" ")[0])}.</h1>
      <p class="t-help mt-1 text-body">${st.isManager() ? "Your team's day and what needs a decision." : "Your visits and the next steps that matter."}</p></div>
    <div class="flex gap-2"><button class="btn btn-secondary" data-action="play-briefing" id="brief-btn">${I("volume")}Play briefing</button>
      <button class="btn btn-primary" data-action="open-voice">${I("mic")}Talk to Tayra</button></div>
  </div>

  <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
    <a href="#visits" class="card block hover:border-line-strong"><p class="stat-label">Visits today</p><p class="stat-value">${visits.length}</p><p class="t-help mt-1">${visits.filter((v) => v.status === "done").length} done</p></a>
    <a href="#tasks" class="card block hover:border-line-strong"><p class="stat-label">Tasks due</p><p class="stat-value">${tasks.length}</p><p class="${tasks.some((x) => x.due < t) ? "stat-delta-down" : "t-help"} mt-1">${tasks.filter((x) => x.due < t).length} overdue</p></a>
    <a href="#approvals" class="card block hover:border-line-strong"><p class="stat-label">Waiting for you</p><p class="stat-value">${pending.length}</p><p class="t-help mt-1">Approvals in Human Command</p></a>
    <a href="#pipeline" class="card block hover:border-line-strong"><p class="stat-label">Weighted pipeline</p><p class="stat-value">${inrShort(weighted)}</p><p class="t-help mt-1">${deals.length} open deals</p></a>
  </div>

  <div class="mt-4 grid gap-4 xl:grid-cols-[1.5fr_1fr]">
    <div class="card">
      <div class="card-header"><span class="card-title flex items-center gap-2">${I("route", "size-4 text-fg-subtle")}Today's route</span><a class="link text-label" href="#visits">Open map</a></div>
      ${visits.length ? `<ul class="divide-y divide-line">${visits.map((v) => visitRow(v)).join("")}</ul>` : `<div class="empty py-8"><p class="text-body font-medium">No visits today</p><p class="t-help">Plan one from the Visits page.</p></div>`}
    </div>
    <div class="space-y-4">
      <div class="card">
        <div class="card-header"><span class="card-title">Needs attention</span><span class="count">${attention.length}</span></div>
        ${attention.length ? `<ul class="space-y-3">${attention.slice(0, 4).map(({ d, h }) => `
          <li><a href="#deal-${d.id}" class="flex items-start gap-3 rounded-btn p-1 -m-1 hover:bg-surface-muted">
            <span class="mt-0.5 grid size-9 shrink-0 place-items-center rounded-pill text-label font-semibold tabular-nums ${h.tone === "danger" ? "bg-danger-tint text-danger-ink" : "bg-pending-tint text-pending-ink"}">${h.score}</span>
            <span class="min-w-0"><span class="block truncate text-body font-medium">${esc(d.name)}</span><span class="block text-label text-fg-muted">${esc(h.reasons.slice(0, 2).join(" · "))}</span></span></a></li>`).join("")}</ul>`
          : '<p class="t-help">Every open deal is on track.</p>'}
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">Due today</span><a class="link text-label" href="#tasks">All tasks</a></div>
        ${tasks.length ? `<ul class="space-y-2">${tasks.slice(0, 6).map((x) => `<li class="flex items-start gap-2"><input type="checkbox" class="checkbox mt-0.5" data-action="toggle-task" data-id="${x.id}" aria-label="Mark done">
          <div class="min-w-0 flex-1"><p class="text-body">${esc(x.title)}</p><p class="text-label ${x.due < t ? "text-danger-ink" : "text-fg-subtle"}">${relDay(x.due)}${x.dealId ? ` · ${esc(st.account(st.deal(x.dealId).accountId).name)}` : ""}</p></div></li>`).join("")}</ul>` : '<p class="t-help">Nothing due.</p>'}
      </div>
    </div>
  </div>
  ${team}`;
}
