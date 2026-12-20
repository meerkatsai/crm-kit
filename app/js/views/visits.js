import * as st from "../store.js";
import * as ai from "../ai.js";
import { esc, I, fmtDate, fmtTime, ago, toast, openSheet, closeOverlay, statusChip, openModal, modalHead } from "../ui.js";
import { visitRow } from "./today.js";

let day = 0;
let dict = null, dictUnsub = null;
export function initDictation() {
  (async () => { try { if (window.claude?.use) dict = await window.claude.use("dictation"); } catch { dict = null; } })();
}
export const dictation = () => dict;

const dayStr = () => new Date(Date.now() + day * 864e5).toLocaleDateString("en-CA");

function map(visits) {
  const s = st.state();
  const accts = st.isManager() ? s.accounts : s.accounts.filter((a) => a.ownerId === s.me || visits.some((v) => v.accountId === a.id));
  const all = accts.flatMap((a) => a.sites.map((x) => ({ a, x })));
  if (!all.length) return "";
  // Frame the map on today's route (or the rep's territory), and keep nearby accounts in view.
  const base = visits.length ? visits.map((v) => st.site(v.accountId, v.siteId)).filter(Boolean) : all.map((p) => p.x);
  const med = (arr) => [...arr].sort((m, n) => m - n).at(Math.floor(arr.length / 2));
  const cLat = med(base.map((b) => b.lat)), cLng = med(base.map((b) => b.lng));
  const pts = all.filter((p) => Math.abs(p.x.lat - cLat) < 0.6 && Math.abs(p.x.lng - cLng) < 0.6);
  const lats = pts.map((p) => p.x.lat).concat(base.map((b) => b.lat)), lngs = pts.map((p) => p.x.lng).concat(base.map((b) => b.lng));
  let minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const span = Math.max(maxLat - minLat, maxLng - minLng, 0.2) * 0.65;
  const mLat = (minLat + maxLat) / 2, mLng = (minLng + maxLng) / 2;
  minLat = mLat - span; maxLat = mLat + span; minLng = mLng - span * 1.6; maxLng = mLng + span * 1.6;
  const W = 640, H = 360;
  const X = (lng) => 24 + ((lng - minLng) / (maxLng - minLng)) * (W - 48);
  const Y = (lat) => 24 + (1 - (lat - minLat) / (maxLat - minLat)) * (H - 48);
  const right = (x) => x > W - 200;
  const lastVisit = (aid) => s.visits.filter((v) => v.accountId === aid && v.status === "done").map((v) => v.checkOutAt || v.start).sort().at(-1);
  const route = visits.map((v) => st.site(v.accountId, v.siteId)).filter(Boolean);
  const path = route.map((p, i) => `${i ? "L" : "M"}${X(p.lng).toFixed(1)} ${Y(p.lat).toFixed(1)}`).join(" ");
  const dots = pts.map(({ a, x }) => {
    const lv = lastVisit(a.id); const quiet = !lv || Date.now() - Date.parse(lv) > 21 * 864e5;
    const onRoute = visits.some((v) => v.siteId === x.id);
    return onRoute ? "" : `<g><circle cx="${X(x.lng)}" cy="${Y(x.lat)}" r="5" fill="${quiet ? "#fef9c3" : "#f5f5f5"}" stroke="${quiet ? "#ca8a04" : "#a3a3a3"}"/><text x="${right(X(x.lng)) ? X(x.lng) - 9 : X(x.lng) + 9}" y="${Y(x.lat) + 4}" text-anchor="${right(X(x.lng)) ? "end" : "start"}" font-size="11" fill="#737373">${esc(a.name)}</text></g>`;
  }).join("");
  const stops = visits.map((v, i) => { const p = st.site(v.accountId, v.siteId); if (!p) return ""; const done = v.status === "done";
    return `<g><circle cx="${X(p.lng)}" cy="${Y(p.lat)}" r="12" fill="${done ? "#dcfce7" : "#0a0a0a"}" stroke="${done ? "#16a34a" : "#0a0a0a"}"/><text x="${X(p.lng)}" y="${Y(p.lat) + 4}" text-anchor="middle" font-size="11" font-weight="600" fill="${done ? "#15803d" : "#fff"}">${i + 1}</text>
      <text x="${right(X(p.lng)) ? X(p.lng) - 17 : X(p.lng) + 17}" y="${Y(p.lat) - 4}" text-anchor="${right(X(p.lng)) ? "end" : "start"}" font-size="12" font-weight="600" fill="#171717">${esc(st.account(v.accountId).name)}</text><text x="${right(X(p.lng)) ? X(p.lng) - 17 : X(p.lng) + 17}" y="${Y(p.lat) + 11}" text-anchor="${right(X(p.lng)) ? "end" : "start"}" font-size="11" fill="#525252">${fmtTime(v.start)} · ${esc(p.city)}</text></g>`; }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="h-auto w-full" role="img" aria-label="Route map of ${visits.length} visits">
    <rect width="${W}" height="${H}" fill="#fafafa"/>
    ${path ? `<path d="${path}" fill="none" stroke="#2563eb" stroke-width="2" stroke-dasharray="6 5"/>` : ""}${dots}${stops}</svg>`;
}

export function render() {
  const s = st.state(), dstr = dayStr();
  const visits = st.scope(s.visits).filter((v) => v.start.slice(0, 10) === dstr).sort((a, b) => a.start.localeCompare(b.start));
  const quiet = st.scope(s.accounts).filter((a) => { const lv = s.visits.filter((v) => v.accountId === a.id && v.status === "done").map((v) => v.checkOutAt).sort().at(-1); return !lv || Date.now() - Date.parse(lv) > 21 * 864e5; });
  const recent = st.scope(s.visits).filter((v) => v.status === "done").sort((a, b) => (b.checkOutAt || "").localeCompare(a.checkOutAt || "")).slice(0, 5);
  return `
  <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div><h1 class="t-h3">Visits</h1><p class="t-help mt-1 text-body">Plan the route, check in on site, and debrief by voice when you leave.</p></div>
    <div class="segmented">${[[-1, "Yesterday"], [0, "Today"], [1, "Tomorrow"]].map(([n, l]) => `<button class="segment ${day === n ? "segment-active" : ""}" data-action="visit-day" data-id="${n}">${l}</button>`).join("")}</div>
  </div>
  <div class="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
    <div class="embed"><div class="embed-bar"><i></i><i></i><i></i><span class="ml-2 text-label text-fg-subtle">${fmtDate(dstr)} · ${visits.length} stop${visits.length === 1 ? "" : "s"} · yellow = not visited in 21+ days</span></div>${map(visits)}</div>
    <div class="space-y-4">
      <div class="card"><div class="card-header"><span class="card-title">Route, in order</span></div>
        ${visits.length ? `<ul class="divide-y divide-line">${visits.map((v) => visitRow(v, true)).join("")}</ul>` : '<p class="t-help">No visits on this day.</p>'}</div>
      <div class="card"><div class="card-header"><span class="card-title">Going quiet</span><span class="count">${quiet.length}</span></div>
        ${quiet.length ? `<ul class="space-y-2">${quiet.map((a) => `<li class="flex items-center justify-between gap-2"><a class="text-body font-medium hover:underline" href="#account-${a.id}">${esc(a.name)}</a><span class="t-help">Tier ${esc(a.tier)} · ${esc(a.sites[0].city)}</span></li>`).join("")}</ul>` : '<p class="t-help">Every account visited in the last 3 weeks.</p>'}</div>
    </div>
  </div>
  <div class="card mt-4"><div class="card-header"><span class="card-title">Recent debriefs</span></div>
    ${recent.length ? `<ul class="divide-y divide-line">${recent.map((v) => `<li class="py-3"><button class="w-full text-left" data-action="open-debrief" data-id="${v.id}"><p class="text-body font-medium">${esc(st.account(v.accountId).name)} <span class="font-normal text-fg-subtle">· ${ago(v.checkOutAt)}</span></p><p class="line-clamp-2 text-label text-fg-muted">${esc(v.notes || "No notes")}</p></button></li>`).join("")}</ul>` : '<p class="t-help">No visits debriefed yet.</p>'}</div>`;
}

// ---------- debrief sheet ----------
let staged = null, busy = false;
function sheet(v) {
  const a = st.account(v.accountId), s = st.site(v.accountId, v.siteId), d = v.dealId && st.deal(v.dealId);
  const done = v.status === "done";
  return `<div class="flex items-center justify-between border-b border-line px-5 py-4"><div><p class="text-subheading">${esc(a.name)}</p><p class="t-help">${esc(s?.name || "")} · ${esc(v.purpose)}</p></div>
    <button class="btn btn-quiet btn-sm btn-icon" data-action="close-overlay" aria-label="Close">${I("x")}</button></div>
  <div class="flex-1 space-y-4 overflow-auto px-5 py-4">
    <div class="flex flex-wrap gap-2 text-label text-fg-muted">${v.checkInAt ? statusChip("info", `Checked in ${fmtTime(v.checkInAt)}`) : ""}${v.checkOutAt ? statusChip("success", `Out ${fmtTime(v.checkOutAt)}`) : ""}${d ? `<a class="tag" href="#deal-${d.id}">${esc(d.name.split(": ")[1] || d.name)}</a>` : ""}</div>
    <div><div class="mb-1.5 flex items-center justify-between"><label class="label mb-0" for="dbf-notes">What happened?</label>
      ${dict ? `<button class="btn btn-secondary btn-sm" data-action="dictate" data-id="dbf-notes" id="dict-btn">${I("mic", "size-3.5")}<span>Dictate</span></button>` : ""}</div>
      <textarea id="dbf-notes" class="textarea min-h-40" placeholder="Who you met, what they said, what you promised, what happens next…">${esc(v.notes || "")}</textarea>
      <p class="help">${dict ? "Dictation fills the box; edit before you analyse." : "Type your notes. Dictation is available in Chrome and the Claude desktop app."}</p></div>
    ${staged ? `<div class="card-muted"><p class="card-title flex items-center gap-2">${I("sparkles", "size-4 text-violet")}Debrief</p><p class="mt-2 text-body">${esc(staged.summary)}</p>
      <p class="mt-3 t-overline">Sent to Human Command</p><ul class="mt-1 space-y-1">${staged.items.map((x) => `<li class="flex items-center gap-2 text-body">${I("shield", "size-3.5 text-fg-subtle")}${esc(x.title)}</li>`).join("") || '<li class="t-help">Nothing to stage.</li>'}</ul>
      ${staged.specs ? `<p class="mt-2 t-help">${staged.specs} spec${staged.specs > 1 ? "s" : ""} saved to the spec registry.</p>` : ""}
      ${staged.fallback ? '<p class="mt-2 help">Rule-based extraction: Claude isn\'t available in this view.</p>' : ""}
      <a href="#approvals" class="btn btn-primary btn-sm mt-3" data-action="close-overlay">Review in Human Command</a></div>` : ""}
  </div>
  <div class="flex justify-end gap-2 border-t border-line bg-surface-muted px-5 py-3">
    <button class="btn btn-secondary" data-action="close-overlay">Close</button>
    <button class="btn btn-cta" data-action="run-debrief" data-id="${v.id}" ${busy ? "disabled" : ""}>${I("sparkles", "size-4")}${busy ? "Analysing…" : done ? "Analyse notes" : "Check out & analyse"}</button></div>`;
}
export function openDebrief(id) { staged = null; const v = st.state().visits.find((x) => x.id === id); openSheet(sheet(v), { close: stopDictation }); }
const reSheet = (v) => { const ta = document.getElementById("dbf-notes"); if (ta) v.notes = ta.value; document.querySelector("aside.sheet").innerHTML = sheet(v); };

function stopDictation() { try { dict?.stop(); } catch {} dictUnsub?.(); dictUnsub = null; }
export function toggleDictation(targetId, btn) {
  if (!dict) return;
  const ta = document.getElementById(targetId);
  if (btn.dataset.on === "1") { stopDictation(); btn.dataset.on = ""; btn.querySelector("span").textContent = "Dictate"; return; }
  const base = ta.value ? ta.value.trimEnd() + " " : "";
  let finals = "";
  dict.start().catch((e) => { if (e?.code !== "dismissed") toast("Dictation isn't available here", "danger"); btn.dataset.on = ""; });
  const offs = [dict.onPartial(({ text }) => { ta.value = base + finals + text; }), dict.onFinal(({ text }) => { finals += text + " "; ta.value = base + finals; }),
    dict.onState(({ state }) => { if (state === "idle") { btn.dataset.on = ""; const sp = btn.querySelector("span"); if (sp) sp.textContent = "Dictate"; } })];
  dictUnsub = () => offs.forEach((o) => typeof o === "function" && o());
  btn.dataset.on = "1"; btn.querySelector("span").textContent = "Stop";
}

export const actions = {
  "visit-day": (el) => { day = +el.dataset.id; return true; },
  "check-in": (el) => { st.checkIn(el.dataset.id); toast("Checked in. Tap 'Check out & debrief' when you leave."); },
  "open-debrief": (el) => openDebrief(el.dataset.id),
  "dictate": (el) => toggleDictation(el.dataset.id, el),
  "run-debrief": async (el) => {
    const v = st.state().visits.find((x) => x.id === el.dataset.id);
    const notes = document.getElementById("dbf-notes").value.trim();
    if (!notes) return toast("Add a few notes first", "danger");
    stopDictation();
    if (v.status !== "done") st.checkOut(v.id, notes); else { v.notes = notes; }
    busy = true; reSheet(v);
    const d = v.dealId ? st.deal(v.dealId) : null;
    const r = await ai.debrief(notes, d);
    const items = ai.stageDebrief(r, d);
    st.log(v.dealId || v.accountId, "visit.debriefed", "field", `Debrief: ${r.summary?.slice(0, 120) || "notes analysed"}`, { source: "agent" });
    busy = false; staged = { summary: r.summary, items, specs: r.specs?.length || 0, fallback: !!r._fallback };
    reSheet(v);
  },
};
