import * as st from "../store.js";
import { esc, I, ago } from "../ui.js";

let cat = "all", src = "all";
const CATS = ["all", "pipeline", "field", "engagement", "commercial", "delivery", "work", "agent"];
const SRCS = [["all", "Anyone"], ["rep", "Reps"], ["voice", "Voice"], ["agent", "AI agents"], ["automation", "Automations"]];

export function render() {
  const s = st.state();
  const scopeIds = new Set(st.scope(s.deals).map((d) => d.id).concat(st.scope(s.accounts).map((a) => a.id)));
  let ev = s.events.filter((e) => st.isManager() || scopeIds.has(e.entityId));
  if (cat !== "all") ev = ev.filter((e) => e.event_category === cat);
  if (src !== "all") ev = ev.filter((e) => e.source === src);
  ev = [...ev].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).slice(0, 80);
  const name = (e) => (e.entity === "deal" ? st.deal(e.entityId)?.name : st.account(e.entityId)?.name) || e.entityId;
  return `
  <div class="mb-5"><h1 class="t-h3">Activity</h1><p class="t-help mt-1 text-body">The event layer: every change, by whom, from which source. Stage gates, agents and voice commands all write here.</p></div>
  <div class="mb-4 flex flex-wrap items-center gap-2">
    <select class="select input-quiet h-8 w-44 text-ui" data-change="act-cat" aria-label="Category">${CATS.map((c) => `<option value="${c}" ${cat === c ? "selected" : ""}>${c === "all" ? "All categories" : c}</option>`).join("")}</select>
    <div class="segmented">${SRCS.map(([k, l]) => `<button class="segment ${src === k ? "segment-active" : ""}" data-action="act-src" data-id="${k}">${l}</button>`).join("")}</div></div>
  <div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Record</th><th>What happened</th><th>Event</th><th>Source</th></tr></thead><tbody>
  ${ev.map((e) => `<tr><td class="text-fg-muted">${ago(e.occurred_at)}</td>
    <td>${e.entity === "deal" ? `<a class="link" href="#deal-${e.entityId}">${esc(name(e).split(": ")[0])}</a>` : esc(name(e))}</td>
    <td class="whitespace-normal text-fg-2">${esc(e.summary)}</td><td><span class="code">${esc(e.event_type)}</span></td>
    <td><span class="tag">${esc(e.source)}${e.actorId ? ` · ${esc(st.user(e.actorId)?.name.split(" ")[0] || "")}` : ""}</span></td></tr>`).join("") || `<tr><td colspan="5" class="text-center text-fg-subtle">No events match.</td></tr>`}
  </tbody></table></div>`;
}
export const actions = { "act-src": (el) => { src = el.dataset.id; return true; } };
export const changes = { "act-cat": (v) => { cat = v; } };
