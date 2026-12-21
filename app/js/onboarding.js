// Voice onboarding: About you → a call with Tayra → review the setup → import → tomorrow's plan → invite.
// Follows "Onboarding flow: voice-configured CRM". Nothing in the CRM changes until Apply.
import * as api from "./api.js";
import * as cloud from "./cloud.js";
import { COUNTRIES, byIso, countryFromPhone, toE164, guessTimezone, DAYS, DATE_FORMATS, TEAM_SIZES, INDUSTRIES, ROLES } from "./countries.js";
import { esc, I } from "./ui.js";

const $ = (id) => document.getElementById(id);
let pollTimer = null;
const stopPolling = () => { clearTimeout(pollTimer); pollTimer = null; };

function page(inner, width = "max-w-lg") {
  stopPolling();
  document.getElementById("sidebar").style.display = "none";
  document.querySelector("header.topbar").style.display = "none";
  document.getElementById("main").innerHTML = `<div class="mx-auto my-[8vh] ${width} px-4">
    <div class="mb-6 flex items-center gap-2"><span class="grid size-8 place-items-center rounded-btn bg-ink text-label font-semibold text-white">F</span><p class="text-subheading">Field CRM</p></div>
    ${inner}</div>`;
  window.scrollTo(0, 0);
}
const steps = (at) => {
  const list = ["About you", "Call with Tayra", "Review", "Import", "Ready"];
  return `<ol class="mb-5 flex flex-wrap gap-x-4 gap-y-1 text-label">${list.map((s, i) => `<li class="${i === at ? "font-medium text-fg" : i < at ? "text-fg-muted" : "text-fg-subtle"}">${i < at ? "✓ " : `${i + 1}. `}${s}</li>`).join("")}</ol>`;
};
const errorLine = (form, msg) => { const el = form.querySelector(".form-error"); if (el) el.textContent = msg || ""; };
const busy = (form, on) => form.querySelectorAll("button, input, select, textarea").forEach((x) => (x.disabled = on));
const pretty = (e164) => {
  const c = countryFromPhone(e164); if (!c) return e164 || "";
  const rest = e164.slice(c.dial.length + 1);
  return `+${c.dial} ${rest.length > 6 ? rest.slice(0, rest.length - 5) + " " + rest.slice(-5) : rest}`;
};
const dayRange = (days) => (days || []).map((d) => DAYS[d - 1]).join(", ");
const fmt12 = (hhmm) => { if (!hhmm) return ""; const [h, m] = hhmm.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

// =====================================================================================
// Page 2: the number Tayra calls. Everything else she asks on the call.
// =====================================================================================
const localeFor = (c) => ({ country: c.iso, currency: c.currency, timezone: guessTimezone(c), dateFormat: c.dateFormat,
  numberFormat: c.numberFormat, workingDays: [...c.workingDays], weekStart: c.weekStart });
const browserCountry = () => { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; return COUNTRIES.find((c) => c.timezones.includes(tz)) || byIso("IN"); };
const phoneField = (country, help) => `<div><label class="label" for="ab-ph">Mobile number</label>
  <div class="flex gap-2"><select id="ab-cc" class="select w-40 shrink-0" aria-label="Country code">${COUNTRIES.map((c) => `<option value="${c.iso}" ${c.iso === country.iso ? "selected" : ""}>${esc(c.name)} +${c.dial}</option>`).join("")}</select>
  <input id="ab-ph" name="phone" class="input" type="tel" required autocomplete="tel" inputmode="tel" placeholder="98765 43210"></div>
  <p class="help">${help}</p></div>`;
/** Keeps the country picker in step with a +code typed into the number. */
const wirePhone = (getCountry, setCountry) => {
  $("ab-cc").onchange = (e) => setCountry(byIso(e.target.value));
  $("ab-ph").oninput = (e) => { const c = countryFromPhone(e.target.value); if (c && c.dial !== getCountry().dial) { $("ab-cc").value = c.iso; setCountry(c); } };
};
// ---------- Meerkats staff: pick the voice agent for a test call ----------
export const ENGINE_LABELS = { openai_realtime: "GPT Realtime (OpenAI)", claude_sarvam: "Claude Haiku 5.5 + Sarvam",
  claude_deepgram: "Claude Haiku 5.5 + Deepgram (Pipecat)", deepgram_agent: "Deepgram Voice Agent (Claude Haiku 5.5)" };
/** Fills the slot with the voice agent picker, for staff only. Agents without their keys are shown, but can't be picked. */
async function enginePicker() {
  const slot = $("eng-slot");
  if (!slot || !cloud.info().identity?.staff) return;
  let r;
  try { r = await api.call("GET", "/staff/voice-engines"); } catch { return; }
  if (!$("eng-slot")) return;
  const def = r.default ? ENGINE_LABELS[r.default] || r.default : "";
  slot.innerHTML = `<div class="rounded-btn border border-line p-3"><label class="label" for="eng-pick">Voice agent <span class="text-fg-subtle">· Meerkats team only</span></label>
    <select id="eng-pick" class="select h-8 text-ui"><option value="">${esc(def ? `Default: ${def}` : "Default")}</option>${Object.entries(ENGINE_LABELS).map(([k, l]) =>
      `<option value="${k}" ${r.engines.includes(k) ? "" : "disabled"}>${esc(l)}${r.engines.includes(k) ? "" : " (keys not set)"}</option>`).join("")}</select>
    ${r.error ? `<p class="t-help mt-1 text-danger-ink">${esc(r.error)}</p>` : ""}</div>`;
}
const pickedEngine = () => $("eng-pick")?.value || undefined;

async function start(form, body) {
  busy(form, true); errorLine(form, "");
  try {
    const r = await api.call("POST", "/onboarding", body);
    api.setOrg(r.organization.id);
    resume(r.onboarding);
  } catch (err) { busy(form, false); errorLine(form, err.message); }
}

export function aboutYou(identity, { onBack } = {}) {
  // A server without the voice service can't call: go straight to setting up without a call.
  if (identity?.calls === false) return setUpYourself(identity, { onBack, noCalls: true });
  let country = browserCountry();
  page(`${steps(0)}<div class="card">
    <p class="text-subheading">Set up your CRM with Tayra</p>
    <p class="t-help mt-1">Tayra, our AI assistant, calls you and sets up the CRM from your answers. It takes about ten minutes.</p>
    <form id="ab-form" class="mt-4 space-y-3" novalidate>
      ${phoneField(country, "Tayra calls this number. Typing +code picks the country.")}
      <div id="eng-slot"></div>
      <p class="form-error text-label text-danger-ink" role="alert"></p>
      <button class="btn btn-primary w-full">${I("phone", "size-4")} Call me now</button>
      <p class="t-help text-center">The call is recorded to set up your CRM.</p>
    </form>
    <div class="mt-4 flex justify-between gap-3"><button class="t-help underline" id="ab-back">${onBack ? "Back" : "Sign out"}</button><button class="t-help underline" id="ab-nocall">Set up without a call</button></div>
  </div>`);
  const form = $("ab-form");
  wirePhone(() => country, (c) => { if (c) country = c; });
  $("ab-back").onclick = onBack || (async () => { await api.signOut(); location.reload(); });
  $("ab-nocall").onclick = () => setUpYourself(identity, { onBack: () => aboutYou(identity, { onBack }) });
  $("ab-ph").focus();
  enginePicker();
  form.onsubmit = (e) => {
    e.preventDefault();
    const phone = toE164($("ab-ph").value, country);
    if (!phone) return errorLine(form, "Enter your mobile number, with its country code if it's not from the country picked.");
    // The country, currency and time zone come from the number; Tayra confirms them on the call.
    start(form, { phone, locale: localeFor(country), call: true, consent: true, engine: pickedEngine() });
  };
}

// Without a call: the details Tayra would have asked, then the setup editor.
function setUpYourself(identity, { onBack, noCalls = false }) {
  const domain = (identity?.email || "").split("@")[1] || "";
  const free = /^(gmail|googlemail|yahoo|hotmail|outlook|live|icloud|me|aol|proton|protonmail|zoho|rediffmail)\./i.test(domain);
  const guessName = free || !domain ? "" : domain.split(".")[0].replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  let country = browserCountry();
  let loc = localeFor(country);

  page(`${steps(0)}<div class="card">
    <p class="text-subheading">Tell us about you</p>
    <p class="t-help mt-1">Signed in as ${esc(identity?.email || "")}. Next you set up the CRM yourself.</p>
    <form id="ab-form" class="mt-4 space-y-3" novalidate>
      <div><label class="label" for="ab-co">Company name</label><input id="ab-co" name="company" class="input" required maxlength="200" value="${esc(guessName)}" placeholder="e.g. Northstar Pharma"></div>
      <div class="grid gap-3 sm:grid-cols-2">
        <div><label class="label" for="ab-ind">Industry</label><select id="ab-ind" name="industry" class="select" required><option value="">Choose…</option>${INDUSTRIES.map((x) => `<option>${esc(x)}</option>`).join("")}</select></div>
        <div><label class="label" for="ab-role">Your role</label><select id="ab-role" name="role" class="select" required><option value="">Choose…</option>${ROLES.map((x) => `<option>${esc(x)}</option>`).join("")}</select></div>
      </div>
      ${phoneField(country, "Typing +code picks the country.")}
      <div class="grid gap-3 sm:grid-cols-2">
        <div><label class="label" for="ab-team">Team size</label><select id="ab-team" name="teamSize" class="select" required><option value="">Choose…</option>${TEAM_SIZES.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></div>
        <div><label class="label" for="ab-city">Your city</label><input id="ab-city" name="city" class="input" maxlength="80" placeholder="e.g. Pune" autocomplete="address-level2"></div>
      </div>
      <div class="rounded-card bg-surface-sunken p-3">
        <div class="flex items-start justify-between gap-3"><div><p class="text-label font-medium text-fg">From your number</p><p class="t-help" id="ab-sum"></p></div><button type="button" class="btn btn-quiet btn-sm" id="ab-edit">Change</button></div>
        <div id="ab-loc" class="mt-3 hidden grid gap-3 sm:grid-cols-2"></div>
      </div>
      <p class="form-error text-label text-danger-ink" role="alert"></p>
      <button class="btn btn-primary w-full">Continue</button>
    </form>
    <div class="mt-4 flex justify-between gap-3"><button class="t-help underline" id="ab-back">${onBack ? "Back" : "Sign out"}</button>${noCalls ? "" : '<button class="t-help underline" id="ab-call">Have Tayra call me instead</button>'}</div>
  </div>`);

  const form = $("ab-form");
  const renderSum = () => { $("ab-sum").textContent = `${byIso(loc.country)?.name || loc.country} · ${loc.currency} · ${loc.timezone.replace(/_/g, " ")} · ${loc.dateFormat} · ${dayRange(loc.workingDays)}`; };
  const renderLoc = () => {
    renderSum();
    const c = byIso(loc.country);
    const zones = [...new Set([...(c?.timezones || []), loc.timezone])];
    $("ab-loc").innerHTML = `
      <div><label class="label" for="ab-cur">Currency</label><input id="ab-cur" class="input uppercase" maxlength="3" value="${esc(loc.currency)}"></div>
      <div><label class="label" for="ab-tz">Time zone</label><select id="ab-tz" class="select">${zones.map((z) => `<option ${z === loc.timezone ? "selected" : ""} value="${esc(z)}">${esc(z.replace(/_/g, " "))}</option>`).join("")}</select></div>
      <div><label class="label" for="ab-df">Date format</label><select id="ab-df" class="select">${DATE_FORMATS.map((d) => `<option ${d === loc.dateFormat ? "selected" : ""}>${d}</option>`).join("")}</select></div>
      <div><span class="label">Working days</span><div class="flex flex-wrap gap-1">${DAYS.map((d, i) => `<label class="flex items-center gap-1 text-label"><input type="checkbox" data-day="${i + 1}" ${loc.workingDays.includes(i + 1) ? "checked" : ""}>${d}</label>`).join("")}</div></div>`;
    $("ab-cur").oninput = (e) => { loc.currency = e.target.value.toUpperCase().replace(/[^A-Z]/g, ""); renderSum(); };
    $("ab-tz").onchange = (e) => { loc.timezone = e.target.value; renderSum(); };
    $("ab-df").onchange = (e) => { loc.dateFormat = e.target.value; renderSum(); };
    $("ab-loc").querySelectorAll("[data-day]").forEach((cb) => (cb.onchange = () => {
      loc.workingDays = [...$("ab-loc").querySelectorAll("[data-day]:checked")].map((x) => +x.dataset.day); renderSum(); }));
  };
  renderLoc();
  wirePhone(() => country, (c) => { if (!c || c.iso === loc.country) return; country = c; loc = localeFor(c); renderLoc(); });
  $("ab-edit").onclick = () => $("ab-loc").classList.toggle("hidden");
  $("ab-back").onclick = onBack || (async () => { await api.signOut(); location.reload(); });
  if (!noCalls) $("ab-call").onclick = onBack;
  (guessName ? $("ab-ind") : $("ab-co")).focus();

  form.onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form).entries());
    const phone = toE164(f.phone, country);
    if (!f.company?.trim() || !f.industry || !f.role || !f.teamSize) return errorLine(form, "Fill in your company, industry, role and team size.");
    if (!phone) return errorLine(form, "Enter your mobile number, with its country code if it's not from the country picked.");
    if (!/^[A-Z]{3}$/.test(loc.currency) || !loc.workingDays.length) return errorLine(form, "Check the currency and working days.");
    start(form, { company: f.company.trim(), industry: f.industry, role: f.role, phone, city: f.city?.trim() || undefined,
      teamSize: f.teamSize, locale: loc, call: false, consent: false });
  };
}

// =====================================================================================
// Where an unfinished onboarding picks up
// =====================================================================================
/** Shows the right screen for the session's status. Returns false if there's nothing to show. */
export function resume(s) {
  if (!s || s.status === "applied" || s.status === "skipped") return false;
  // Without a call there's nothing to read back yet: start in the editor.
  const empty = Object.keys(s.draft || {}).every((k) => k === "locale" || k === "headquarters");
  if (s.status === "review") reviewScreen(s, empty && !s.transcript?.length);
  else callScreen(s);
  return true;
}

// =====================================================================================
// The call: live progress while Tayra talks
// =====================================================================================
const TOPICS = [["company", "Your company and role"], ["locale", "Country, currency and time zone"], ["regions", "Headquarters and regions"],
  ["business", "The business, and what a visit is called"], ["accountTypes", "Who your reps meet"], ["accountFields", "What to know about each"],
  ["visitFields", "What to note after a visit"], ["pipeline", "How deals progress"], ["products", "What you sell and pricing", ["pricing"]],
  ["team", "Team and approvals"], ["dataSources", "Where your data lives"], ["briefing", "Morning brief time"]];
const covered = (draft, key, also = []) => key === "accountFields"
  ? (draft.accountTypes || []).some((t) => (t.fields || []).length) : [key, ...also].some((k) => draft[k] !== undefined);

/** Works alone: from sign-up, or from what they told Tayra. */
const isSolo = (s) => (s.draft?.company?.teamSize || s.profile?.teamSize) === "1";

function callScreen(s) {
  const solo = isSolo(s);
  const draft = s.draft || {};
  const live = s.status === "calling" || s.status === "in_call";
  const head = {
    ready: ["Getting ready to call", "One moment."],
    calling: [`Calling ${pretty(s.phone)}`, "Pick up when your phone rings. Tayra will greet you by name."],
    in_call: ["On the call with Tayra", "Answer in your own words; this page fills in as you talk."],
    no_answer: ["Tayra couldn't reach you", "The phone wasn't answered. Call again when you're ready."],
    failed: ["The call didn't go through", s.call_error || "Something went wrong placing the call."],
  }[s.status] || ["Setting up", ""];
  page(`${steps(1)}<div class="card">
    <div class="flex items-center gap-3">${live ? `<span class="relative flex size-3"><span class="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60"></span><span class="relative inline-flex size-3 rounded-full bg-success"></span></span>` : ""}
      <div><p class="text-subheading">${esc(head[0])}</p><p class="t-help mt-0.5">${esc(head[1])}</p></div></div>
    <ul class="mt-5 space-y-2">${TOPICS.filter(([k]) => !(solo && k === "team") && !(k === "company" && s.profile?.company)).map(([k, label, also]) => {
      const done = covered(draft, k, also);
      return `<li class="flex items-center gap-2 text-ui ${done ? "text-fg" : "text-fg-subtle"}"><span class="grid size-5 place-items-center rounded-full ${done ? "bg-success text-white" : "border border-line"}">${done ? I("check", "size-3") : ""}</span>${esc(label)}</li>`;
    }).join("")}</ul>
    ${live ? "" : `<div id="eng-slot" class="mt-5"></div><div class="mt-3 flex flex-wrap gap-2">${s.call_attempts < 5 ? `<button class="btn btn-primary" id="cl-again">${I("phone", "size-4")} Call me again</button>` : ""}<button class="btn btn-secondary" id="cl-manual">Set up without a call</button></div>`}
    <p class="form-error mt-3 text-label text-danger-ink" role="alert"></p>
  </div>
  <p class="t-help mt-3 text-center"><button class="underline" id="cl-later">Finish later and go to the CRM</button></p>`);

  const card = document.querySelector(".card");
  if ($("cl-again")) $("cl-again").onclick = async () => {
    $("cl-again").disabled = true;
    try { callScreen((await api.org("POST", "/onboarding/call", { engine: pickedEngine() })).onboarding); } catch (err) { $("cl-again").disabled = false; errorLine(card, err.message); }
  };
  if ($("cl-manual")) $("cl-manual").onclick = async () => {
    try { reviewScreen((await api.org("PUT", "/onboarding/draft", s.draft || {})).onboarding, true); } catch (err) { errorLine(card, err.message); }
  };
  if (!live && $("cl-again")) enginePicker();
  $("cl-later").onclick = async () => { if (!live) await api.org("POST", "/onboarding/skip").catch(() => {}); location.reload(); };

  if (live || s.status === "ready") {
    pollTimer = setTimeout(async () => {
      try {
        const { onboarding } = await api.org("GET", "/onboarding");
        if (onboarding.status === "review") return reviewScreen(onboarding);
        callScreen(onboarding);
      } catch { callScreen(s); }
    }, 2000);
  }
}

// =====================================================================================
// Review: the setup read back, with Apply and Change something
// =====================================================================================
const FIELD_TYPES = [["text", "Text"], ["long_text", "Long text"], ["number", "Number"], ["currency", "Amount"], ["date", "Date"], ["boolean", "Yes / no"],
  ["select", "Choice"], ["multi_select", "Several choices"], ["phone", "Phone"], ["email", "Email"], ["url", "Link"]];
const typeLabel = (t) => FIELD_TYPES.find(([k]) => k === t)?.[1] || t;
const fieldText = (f) => `${f.label} (${typeLabel(f.type)}${f.options?.length ? ": " + f.options.join(", ") : ""})`;
const APPROVALS = [["discounts", "Discounts above the limit"], ["outbound_email", "Emails to customers"], ["data_export", "Exporting contacts"]];
const SOURCES = [["spreadsheet", "Spreadsheet"], ["email", "Email"], ["calendar", "Calendar"], ["other_crm", "Another CRM"], ["none", "Nowhere yet"]];

/** What Tayra and the person set up, as rows. The staff Onboarding calls page shows the same. */
export function setupSummary(s) {
  const d = s.draft || {};
  const solo = isSolo(s);
  const askedOnCall = !s.profile?.company;
  const row = (label, value) => `<div class="grid gap-1 py-2 sm:grid-cols-[11rem_1fr]"><p class="text-label text-fg-muted">${esc(label)}</p><div class="text-ui text-fg">${value || '<span class="text-fg-subtle">Not set</span>'}</div></div>`;
  const list = (xs) => (xs || []).length ? esc(xs.join(", ")) : "";
  const l = d.locale || {};
  const co = d.company || {};
  return `
    ${askedOnCall ? row("Company", esc([co.name, co.industry, co.teamSize ? teamLabel(co.teamSize) : ""].filter(Boolean).join(" · "))) : ""}
    ${askedOnCall ? row("Your role", esc(co.role || "")) : ""}
    ${row("Country and formats", l.country ? esc(`${byIso(l.country)?.name || l.country} · ${l.currency} · ${(l.timezone || "").replace(/_/g, " ")} · ${l.dateFormat} · ${dayRange(l.workingDays)}`) : "")}
    ${row("Headquarters", esc([d.headquarters?.city, d.headquarters?.region, d.headquarters?.country].filter(Boolean).join(", ")))}
    ${row("Sells in", list(d.regions))}
    ${row("What you sell", esc(d.business?.offering || ""))}
    ${row("A visit is called", esc(d.business?.visitLabel || ""))}
    ${row("Account types", (d.accountTypes || []).map((t) => `<p><span class="font-medium">${esc(t.label)}</span>${t.fields?.length ? `: <span class="text-fg-muted">${esc(t.fields.map(fieldText).join("; "))}</span>` : ""}</p>`).join(""))}
    ${row(`After a ${(d.business?.visitLabel || "visit").toLowerCase()}`, esc((d.visitFields || []).map(fieldText).join("; ")))}
    ${row("Pipeline", d.pipeline ? (d.pipeline.enabled ? esc([...(d.pipeline.stages || []).map((x) => x.name), "Won", "Lost"].join(" → ")) : "No pipeline: visits and orders only") : "")}
    ${row("Products", (d.products || []).length ? esc(d.products.map((p) => p.name + (p.price != null ? ` (${l.currency || ""} ${p.price}${p.unit ? "/" + p.unit : ""})` : "")).join(", ")) : "")}
    ${row("Discount without approval", d.pricing?.discountLimitPct != null ? `Up to ${esc(d.pricing.discountLimitPct)}%` : "")}
    ${solo ? "" : row("Team", esc([d.team?.structure, d.team?.territories?.length ? "Territories: " + d.team.territories.join(", ") : ""].filter(Boolean).join(". ")))}
    ${solo ? "" : row("Needs a manager's OK", d.team?.approvals ? (d.team.approvals.length ? esc(d.team.approvals.map((a) => APPROVALS.find(([k]) => k === a)?.[1] || a).join(", ")) : "Nothing") : "")}
    ${row("Your data today", esc([(d.dataSources?.kinds || []).map((k) => SOURCES.find(([x]) => x === k)?.[1] || k).join(", "), d.dataSources?.detail].filter(Boolean).join(": ")))}
    ${row("Morning brief", d.briefing?.time ? esc(fmt12(d.briefing.time)) : "")}
    ${(d.requests || []).length ? row("Passed to the Meerkats team", `<ul class="list-disc pl-4">${d.requests.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`) : ""}`;
}

function reviewScreen(s, editing = false) {
  const d = structuredClone(s.draft || {});
  const solo = isSolo(s);
  const askedOnCall = !s.profile?.company;
  const summary = setupSummary(s);

  page(`${steps(2)}<div class="card">
    <p class="text-subheading">${editing ? "Change your setup" : "Here's your setup"}</p>
    <p class="t-help mt-1">${editing ? "Edit anything, then save. Nothing changes in the CRM until you apply." : s.transcript?.length ? "From your call with Tayra. Check it, then apply." : "Check it, then apply."}</p>
    <div class="mt-4">${editing ? editForm(d, solo, askedOnCall) : `<div class="divide-y divide-line">${summary}</div>`}</div>
    <p class="form-error mt-3 text-label text-danger-ink" role="alert"></p>
    <div class="mt-5 flex flex-wrap gap-2">${editing
      ? `<button class="btn btn-primary" id="rv-save">Save changes</button><button class="btn btn-secondary" id="rv-cancel">Cancel</button>`
      : `<button class="btn btn-primary" id="rv-apply">${I("check", "size-4")} Apply</button><button class="btn btn-secondary" id="rv-edit">Change something</button>`}</div>
  </div>
  ${!editing && s.transcript?.length ? `<details class="card mt-3"><summary class="cursor-pointer text-ui font-medium">Call transcript</summary><div class="mt-3 max-h-80 space-y-2 overflow-y-auto text-ui">${s.transcript.map((t) => `<p><span class="font-medium ${t.role === "tayra" ? "text-accent-ink" : ""}">${t.role === "tayra" ? "Tayra" : "You"}:</span> ${esc(t.text)}</p>`).join("")}</div></details>` : ""}
  <p class="t-help mt-3 text-center"><button class="underline" id="rv-later">Finish later and go to the CRM</button></p>`, "max-w-2xl");

  const card = document.querySelector(".card");
  $("rv-later").onclick = async () => { await api.org("POST", "/onboarding/skip").catch(() => {}); location.reload(); };
  if (!editing) {
    $("rv-edit").onclick = () => reviewScreen(s, true);
    $("rv-apply").onclick = async () => {
      $("rv-apply").disabled = true; errorLine(card, "");
      try { const r = await api.org("POST", "/onboarding/apply"); importScreen(r.onboarding); }
      catch (err) { $("rv-apply").disabled = false; errorLine(card, err.message); }
    };
    return;
  }
  wireEditForm(d);
  $("rv-cancel").onclick = () => reviewScreen(s);
  $("rv-save").onclick = async () => {
    let draft;
    try { draft = readEditForm(d, solo, askedOnCall); } catch (e) { return errorLine(card, e.message); }
    $("rv-save").disabled = true; errorLine(card, "");
    try { reviewScreen((await api.org("PUT", "/onboarding/draft", draft)).onboarding); }
    catch (err) { $("rv-save").disabled = false; errorLine(card, err.details?.map?.((x) => `${x.field}: ${x.message}`).join("; ") || err.message); }
  };
}

const fieldRows = (fields, owner) => `<div class="space-y-2" data-fields="${owner}">${(fields || []).map((f) => fieldRow(f)).join("")}</div>
  <button type="button" class="btn btn-quiet btn-sm mt-1" data-add-field="${owner}">${I("plus", "size-3.5")} Add a field</button>`;
const fieldRow = (f = { label: "", type: "text", options: [] }) => `<div class="flex flex-wrap gap-2" data-field>
  <input class="input h-8 w-40" data-k="label" value="${esc(f.label)}" placeholder="Field name" aria-label="Field name">
  <select class="select h-8 w-36" data-k="type" aria-label="Type">${FIELD_TYPES.map(([k, v]) => `<option value="${k}" ${f.type === k ? "selected" : ""}>${v}</option>`).join("")}</select>
  <input class="input h-8 min-w-0 flex-1" data-k="options" value="${esc((f.options || []).join(", "))}" placeholder="Choices, comma-separated" aria-label="Choices">
  <button type="button" class="btn btn-quiet btn-sm btn-icon" data-remove aria-label="Remove field">${I("x", "size-3.5")}</button></div>`;
const typeBlock = (t = { label: "", fields: [] }, i = Date.now()) => `<div class="rounded-card border border-line p-3" data-type="${i}">
  <div class="flex gap-2"><input class="input h-8 flex-1" data-type-label value="${esc(t.label)}" placeholder="Account type, e.g. Doctor" aria-label="Account type">
  <button type="button" class="btn btn-quiet btn-sm" data-remove-type>Remove</button></div>
  <div class="mt-2">${fieldRows(t.fields, `type-${i}`)}</div></div>`;
const csv = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
const lines = (s) => String(s || "").split("\n").map((x) => x.trim()).filter(Boolean);
const box = (title, inner) => `<fieldset class="mb-4 rounded-card border border-line p-3"><legend class="px-1 text-label font-medium text-fg">${esc(title)}</legend>${inner}</fieldset>`;

const teamLabel = (v) => TEAM_SIZES.find(([k]) => k === v)?.[1] || v;

function editForm(d, solo, withCompany) {
  const l = d.locale || {};
  const c = byIso(l.country);
  const co = d.company || {};
  return `<form id="rv-form" novalidate>
    ${withCompany ? box("Your company", `<div class="grid gap-3 sm:grid-cols-2">
      <div><label class="label" for="e-co-name">Company name</label><input id="e-co-name" class="input" maxlength="200" value="${esc(co.name || "")}"></div>
      <div><label class="label" for="e-co-ind">Industry</label><input id="e-co-ind" class="input" maxlength="80" list="e-co-inds" value="${esc(co.industry || "")}"><datalist id="e-co-inds">${INDUSTRIES.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></div>
      <div><label class="label" for="e-co-role">Your role</label><input id="e-co-role" class="input" maxlength="80" list="e-co-roles" value="${esc(co.role || "")}"><datalist id="e-co-roles">${ROLES.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></div>
      <div><label class="label" for="e-co-team">Team size</label><select id="e-co-team" class="select"><option value="">Choose…</option>${TEAM_SIZES.map(([v, lb]) => `<option value="${v}" ${co.teamSize === v ? "selected" : ""}>${lb}</option>`).join("")}</select></div></div>`) : ""}
    ${box("Country and formats", `<div class="grid gap-3 sm:grid-cols-2">
      <div><label class="label" for="e-country">Country</label><select id="e-country" class="select">${COUNTRIES.map((x) => `<option value="${x.iso}" ${x.iso === l.country ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
      <div><label class="label" for="e-cur">Currency</label><input id="e-cur" class="input uppercase" maxlength="3" value="${esc(l.currency || "")}"></div>
      <div><label class="label" for="e-tz">Time zone</label><input id="e-tz" class="input" list="e-tzs" value="${esc(l.timezone || "")}"><datalist id="e-tzs">${(c?.timezones || []).map((z) => `<option value="${z}">`).join("")}</datalist></div>
      <div><label class="label" for="e-df">Date format</label><select id="e-df" class="select">${DATE_FORMATS.map((x) => `<option ${x === l.dateFormat ? "selected" : ""}>${x}</option>`).join("")}</select></div>
      <div class="sm:col-span-2"><span class="label">Working days</span><div class="flex flex-wrap gap-2">${DAYS.map((x, i) => `<label class="flex items-center gap-1 text-label"><input type="checkbox" data-wd="${i + 1}" ${(l.workingDays || []).includes(i + 1) ? "checked" : ""}>${x}</label>`).join("")}</div></div></div>`)}
    ${box("Headquarters and regions", `<div class="grid gap-3 sm:grid-cols-3">
      <div><label class="label" for="e-hq-city">City</label><input id="e-hq-city" class="input" value="${esc(d.headquarters?.city || "")}"></div>
      <div><label class="label" for="e-hq-region">State or region</label><input id="e-hq-region" class="input" value="${esc(d.headquarters?.region || "")}"></div>
      <div><label class="label" for="e-hq-country">Country</label><input id="e-hq-country" class="input" value="${esc(d.headquarters?.country || "")}"></div></div>
      <div class="mt-3"><label class="label" for="e-regions">Regions you sell in</label><input id="e-regions" class="input" value="${esc((d.regions || []).join(", "))}" placeholder="Comma-separated"></div>`)}
    ${box("The business", `<div><label class="label" for="e-offer">What you sell, and to whom</label><textarea id="e-offer" class="input min-h-16" rows="2">${esc(d.business?.offering || "")}</textarea></div>
      <div class="mt-3 grid gap-3 sm:grid-cols-2"><div><label class="label" for="e-visit">A customer visit is called</label><input id="e-visit" class="input" value="${esc(d.business?.visitLabel || "Visit")}"></div></div>`)}
    ${box("Account types and what to know about each", `<div class="space-y-3" id="e-types">${(d.accountTypes || []).map((t, i) => typeBlock(t, i)).join("")}</div>
      <button type="button" class="btn btn-secondary btn-sm mt-2" id="e-add-type">${I("plus", "size-3.5")} Add an account type</button>`)}
    ${box("What a rep notes after a visit", fieldRows(d.visitFields, "visit"))}
    ${box("Pipeline", `<label class="flex items-center gap-2 text-ui"><input type="checkbox" id="e-pipe-on" ${d.pipeline?.enabled === false ? "" : "checked"}> Track deals through stages</label>
      <div class="mt-2"><label class="label" for="e-stages">Stages in order, one per line (Won and Lost are added)</label><textarea id="e-stages" class="input min-h-24" rows="4">${esc((d.pipeline?.stages || []).map((x) => x.name).join("\n"))}</textarea></div>`)}
    ${box("Products and pricing", `<p class="help mb-2">One per line: name, price, unit. For example: Amoxicillin 500, 120, strip</p>
      <textarea id="e-products" class="input min-h-24 font-mono text-label" rows="4">${esc((d.products || []).map((p) => [p.name, p.price ?? "", p.unit ?? ""].join(", ").replace(/(, )+$/, "")).join("\n"))}</textarea>
      <div class="mt-3 grid gap-3 sm:grid-cols-2"><div><label class="label" for="e-disc">Most discount without approval (%)</label><input id="e-disc" class="input" type="number" min="0" max="100" step="0.5" value="${esc(d.pricing?.discountLimitPct ?? "")}"></div></div>`)}
    ${solo ? "" : box("Team and approvals", `<div><label class="label" for="e-structure">How the team is set up</label><textarea id="e-structure" class="input min-h-16" rows="2">${esc(d.team?.structure || "")}</textarea></div>
      <div class="mt-3"><label class="label" for="e-terr">Territories</label><input id="e-terr" class="input" value="${esc((d.team?.territories || []).join(", "))}" placeholder="Comma-separated"></div>
      <div class="mt-3"><span class="label">Needs a manager's OK</span><div class="flex flex-wrap gap-3">${APPROVALS.map(([k, v]) => `<label class="flex items-center gap-1 text-ui"><input type="checkbox" data-appr="${k}" ${(d.team?.approvals || []).includes(k) ? "checked" : ""}>${v}</label>`).join("")}</div></div>`)}
    ${box("Your data today", `<div class="flex flex-wrap gap-3">${SOURCES.map(([k, v]) => `<label class="flex items-center gap-1 text-ui"><input type="checkbox" data-src="${k}" ${(d.dataSources?.kinds || []).includes(k) ? "checked" : ""}>${v}</label>`).join("")}</div>
      <div class="mt-3"><label class="label" for="e-src">Details</label><input id="e-src" class="input" value="${esc(d.dataSources?.detail || "")}" placeholder="e.g. An Excel sheet of 400 doctors"></div>`)}
    ${box("Morning brief", `<div class="grid gap-3 sm:grid-cols-2"><div><label class="label" for="e-brief">Time</label><input id="e-brief" class="input" type="time" value="${esc(d.briefing?.time || "")}"></div></div>`)}
  </form>`;
}

function wireEditForm() {
  const form = $("rv-form");
  form.addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.dataset.addField) { form.querySelector(`[data-fields="${t.dataset.addField}"]`).insertAdjacentHTML("beforeend", fieldRow()); }
    else if (t.hasAttribute("data-remove")) t.closest("[data-field]").remove();
    else if (t.hasAttribute("data-remove-type")) t.closest("[data-type]").remove();
    else if (t.id === "e-add-type") $("e-types").insertAdjacentHTML("beforeend", typeBlock());
  });
}

function readEditForm(old, solo, withCompany) {
  const v = (id) => $(id)?.value.trim() ?? "";
  const readFields = (owner) => [...$("rv-form").querySelectorAll(`[data-fields="${owner}"] [data-field]`)].map((r) => {
    const q = (k) => r.querySelector(`[data-k="${k}"]`).value.trim();
    return { label: q("label"), type: q("type"), options: q("type").endsWith("select") ? csv(q("options")) : [] };
  }).filter((f) => f.label);
  const country = v("e-country"), currency = v("e-cur").toUpperCase();
  const workingDays = [...document.querySelectorAll("[data-wd]:checked")].map((x) => +x.dataset.wd);
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency is a three-letter code, like INR.");
  if (!workingDays.length) throw new Error("Pick at least one working day.");
  const prevLoc = old.locale || {};
  const c = byIso(country);
  const d = { ...old };
  if (withCompany) {
    const co = Object.fromEntries([["name", v("e-co-name")], ["industry", v("e-co-ind")], ["role", v("e-co-role")], ["teamSize", v("e-co-team")]].filter(([, x]) => x));
    if (!co.name) throw new Error("Give the company a name.");
    d.company = co;
  }
  d.locale = { country, currency, timezone: v("e-tz"), dateFormat: v("e-df"), workingDays,
    numberFormat: country === prevLoc.country ? prevLoc.numberFormat || c?.numberFormat : c?.numberFormat || "en-US",
    weekStart: country === prevLoc.country ? prevLoc.weekStart || c?.weekStart || 1 : c?.weekStart || 1 };
  const hq = Object.fromEntries([["city", v("e-hq-city")], ["region", v("e-hq-region")], ["country", v("e-hq-country")]].filter(([, x]) => x));
  if (Object.keys(hq).length) d.headquarters = hq; else delete d.headquarters;
  d.regions = csv(v("e-regions"));
  d.business = Object.fromEntries([["offering", v("e-offer")], ["typicalDay", old.business?.typicalDay || ""], ["visitLabel", v("e-visit")]].filter(([, x]) => x));
  d.accountTypes = [...document.querySelectorAll("#e-types [data-type]")].map((b) => ({
    label: b.querySelector("[data-type-label]").value.trim(), fields: readFields(`type-${b.dataset.type}`) })).filter((t) => t.label);
  d.visitFields = readFields("visit");
  d.pipeline = { enabled: $("e-pipe-on").checked, stages: $("e-pipe-on").checked ? lines(v("e-stages")).map((name) => {
    const was = (old.pipeline?.stages || []).find((x) => x.name === name); return was || { name }; }) : [] };
  d.products = lines(v("e-products")).map((ln) => {
    const [name, price, unit] = ln.split(",").map((x) => x.trim());
    const was = (old.products || []).find((x) => x.name.toLowerCase() === (name || "").toLowerCase());
    const p = { name, ...(was?.sku ? { sku: was.sku } : {}) };
    if (price) { const n = Number(price.replace(/[^\d.]/g, "")); if (!Number.isFinite(n)) throw new Error(`Check the price for ${name}.`); p.price = n; }
    if (unit) p.unit = unit;
    return p;
  }).filter((p) => p.name);
  const disc = v("e-disc");
  d.pricing = { ...(old.pricing?.notes ? { notes: old.pricing.notes } : {}), ...(disc !== "" ? { discountLimitPct: Number(disc) } : {}) };
  if (!solo) d.team = { ...(v("e-structure") ? { structure: v("e-structure") } : {}), territories: csv(v("e-terr")),
    approvals: [...document.querySelectorAll("[data-appr]:checked")].map((x) => x.dataset.appr) };
  d.dataSources = { kinds: [...document.querySelectorAll("[data-src]:checked")].map((x) => x.dataset.src), ...(v("e-src") ? { detail: v("e-src") } : {}) };
  if (v("e-brief")) d.briefing = { time: v("e-brief") }; else delete d.briefing;
  // Drop empty sections so the draft only holds what was said or set.
  for (const k of ["regions", "accountTypes", "visitFields", "products"]) if (!d[k].length) delete d[k];
  if (!Object.keys(d.business).length) delete d.business;
  if (!Object.keys(d.pricing).length) delete d.pricing;
  if (!d.dataSources.kinds.length && !d.dataSources.detail) delete d.dataSources;
  return d;
}

// =====================================================================================
// After Apply: import, tomorrow's plan, invite
// =====================================================================================
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((c) => c.trim())) rows.push(row); row = []; } else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}
const COLS = { name: /^(account|company|customer|business|organi[sz]ation|clinic|hospital|shop|store|outlet|doctor|party)(name)?$|^name$/,
  type: /^(account)?type$|^category$|^segment$/, city: /^city$|^town$|^location$/, phone: /^(phone|mobile|contact(number|no)|tel(ephone)?)$/,
  email: /^e?-?mail$/, contact: /^(contact|contactname|person|contactperson|owner)$/, title: /^(title|designation|role)$/ };
const norm = (h) => h.toLowerCase().replace(/[^a-z]/g, "");

function importScreen(s) {
  const d = s.draft || {};
  const types = (d.accountTypes || []).map((t) => t.label);
  const kinds = d.dataSources?.kinds || [];
  page(`${steps(3)}<div class="card">
    <p class="text-subheading">Bring in your customers</p>
    <p class="t-help mt-1">${d.dataSources?.detail ? `You said: ${esc(d.dataSources.detail)}. ` : ""}Upload a CSV with one row per ${types[0] ? esc(types[0].toLowerCase()) : "customer"}. We'll match the columns and skip duplicates.</p>
    ${kinds.includes("other_crm") ? `<p class="t-help mt-2">From another CRM: export your accounts as CSV there, then upload it here.</p>` : ""}
    ${kinds.some((k) => k === "email" || k === "calendar") ? `<p class="t-help mt-2">Importing from email and calendar isn't available yet. Use a CSV for now.</p>` : ""}
    <div class="mt-4"><label class="label" for="im-file">CSV file</label><input id="im-file" type="file" accept=".csv,text/csv" class="input"></div>
    <div id="im-map" class="mt-3"></div>
    <p class="form-error mt-3 text-label text-danger-ink" role="alert"></p>
    <div class="mt-5 flex flex-wrap gap-2"><button class="btn btn-primary hidden" id="im-go">Import</button><button class="btn btn-secondary" id="im-skip">Skip for now</button></div>
  </div>`);
  const card = document.querySelector(".card");
  let rows = null, headers = [], map = {};
  $("im-skip").onclick = () => readyScreen(s, null);
  $("im-file").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 5_000_000) return errorLine(card, "That file is over 5 MB. Split it and import the parts.");
    const all = parseCsv(await file.text());
    if (all.length < 2) return errorLine(card, "The file needs a header row and at least one row of data.");
    [headers, ...rows] = all; errorLine(card, "");
    map = {}; for (const [k, re] of Object.entries(COLS)) { const i = headers.findIndex((h) => re.test(norm(h))); if (i >= 0 && !Object.values(map).includes(i)) map[k] = i; }
    if (map.name === undefined) map.name = 0;
    const pick = (k, label) => `<div><label class="label" for="im-${k}">${label}</label><select id="im-${k}" class="select" data-map="${k}"><option value="">—</option>${headers.map((h, i) => `<option value="${i}" ${map[k] === i ? "selected" : ""}>${esc(h)}</option>`).join("")}</select></div>`;
    $("im-map").innerHTML = `<p class="text-ui">${rows.length} row${rows.length === 1 ? "" : "s"}. Match the columns:</p><div class="mt-2 grid gap-2 sm:grid-cols-3">
      ${pick("name", "Name")}${types.length ? pick("type", "Account type") : ""}${pick("city", "City")}${pick("phone", "Phone")}${pick("email", "Email")}${pick("contact", "Contact person")}${pick("title", "Their title")}</div>`;
    $("im-map").querySelectorAll("[data-map]").forEach((sel) => (sel.onchange = () => { if (sel.value === "") delete map[sel.dataset.map]; else map[sel.dataset.map] = +sel.value; }));
    $("im-go").classList.remove("hidden");
  };
  $("im-go").onclick = async () => {
    if (!rows || map.name === undefined) return errorLine(card, "Pick the column with the name.");
    $("im-go").disabled = true; $("im-skip").disabled = true;
    try { readyScreen(s, await importRows(rows, map, types, (n) => { $("im-go").textContent = `Importing… ${n} of ${rows.length}`; })); }
    catch (err) { errorLine(card, err.message); $("im-go").disabled = false; $("im-skip").disabled = false; $("im-go").textContent = "Import"; }
  };
}

/** Creates accounts (and their contact, if a column names one), skipping names already in the CRM or the file. */
async function importRows(rows, map, types, progress) {
  const existing = new Set((await api.org("GET", "/companies?limit=500")).companies.map((c) => c.name.trim().toLowerCase()));
  const cell = (r, k) => (map[k] === undefined ? "" : String(r[map[k]] ?? "").trim());
  const created = [], skipped = [];
  let i = 0;
  for (const r of rows) {
    progress(++i);
    const name = cell(r, "name").slice(0, 200);
    if (!name) continue;
    if (existing.has(name.toLowerCase())) { skipped.push(name); continue; }
    existing.add(name.toLowerCase());
    const typed = cell(r, "type");
    const type = types.find((t) => t.toLowerCase() === typed.toLowerCase()) || (typed ? typed : "");
    const city = cell(r, "city"), phone = cell(r, "phone"), email = cell(r, "email");
    const id = crypto.randomUUID();
    await api.org("POST", "/companies", { id, name, phone: phone || null, address: city ? { city } : null,
      custom_fields: { industry: "", tier: "C", custom: type ? { account_type: type } : {} } });
    if (city) await api.org("POST", "/sites", { company_id: id, name: city, address: { city } });
    const person = cell(r, "contact");
    if (person || email) {
      const [first, ...rest] = (person || email.split("@")[0]).split(/\s+/);
      await api.org("POST", "/contacts", { company_id: id, first_name: first || null, last_name: rest.join(" ") || null,
        title: cell(r, "title") || null, email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null, phone: phone || null });
    }
    created.push({ id, name, city });
  }
  return { created, skipped };
}

function readyScreen(s, imported) {
  const d = s.draft || {};
  const label = d.business?.visitLabel || "Visit";
  const tz = d.locale?.timezone || "your time zone";
  const work = d.locale?.workingDays?.length ? d.locale.workingDays : [1, 2, 3, 4, 5];
  const tomorrow = new Date(Date.now() + 86400000);
  while (!work.includes(((tomorrow.getDay() + 6) % 7) + 1)) tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow = tomorrow.toDateString() === new Date(Date.now() + 86400000).toDateString();
  const day = tomorrow.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const plan = (imported?.created || []).slice(0, 4);
  page(`${steps(4)}<div class="card">
    <p class="text-subheading">You're set up</p>
    ${imported ? `<p class="t-help mt-1">Imported ${imported.created.length} account${imported.created.length === 1 ? "" : "s"}${imported.skipped.length ? `; skipped ${imported.skipped.length} already in the CRM or repeated in the file` : ""}.</p>` : ""}
    <div class="mt-4 space-y-4">
      <div><p class="text-label font-medium text-fg">${isTomorrow ? "Tomorrow" : "Next working day"}, ${esc(day)}</p>
        ${plan.length ? `<p class="t-help">A first plan: ${plan.length} ${esc(label.toLowerCase())}${plan.length === 1 ? "" : "s"} to start with. Change it any time.</p>
          <ol class="mt-2 space-y-1">${plan.map((p, i) => `<li class="text-ui">${["10:00", "11:30", "14:30", "16:00"][i]} · ${esc(p.name)}${p.city ? ` <span class="text-fg-muted">· ${esc(p.city)}</span>` : ""}</li>`).join("")}</ol>
          <button class="btn btn-secondary btn-sm mt-2" id="rd-plan">Add these to ${isTomorrow ? "tomorrow" : esc(day.split(",")[0])}</button>`
          : `<p class="t-help">Add your first accounts and plan ${esc(label.toLowerCase())}s from the Today page.</p>`}</div>
      ${d.briefing?.time ? `<div><p class="text-label font-medium text-fg">Morning brief</p><p class="t-help">Set for ${esc(fmt12(d.briefing.time))}, ${esc(tz.replace(/_/g, " "))}. You can change it in Settings.</p></div>` : ""}
    </div>
    <p class="form-error mt-3 text-label text-danger-ink" role="alert"></p>
    <div class="mt-5 flex flex-wrap gap-2">${s.profile?.teamSize === "1" ? "" : `<button class="btn btn-primary" id="rd-invite">Invite your team</button>`}<button class="btn ${s.profile?.teamSize === "1" ? "btn-primary" : "btn-secondary"}" id="rd-go">Go to the CRM</button></div>
  </div>`);
  const card = document.querySelector(".card");
  $("rd-go").onclick = () => location.reload();
  if ($("rd-invite")) $("rd-invite").onclick = () => inviteScreen();
  if ($("rd-plan")) $("rd-plan").onclick = async () => {
    $("rd-plan").disabled = true;
    try {
      const me = (await api.org("GET", "")).me;
      const at = (hhmm) => { const t = new Date(tomorrow); const [h, m] = hhmm.split(":"); t.setHours(+h, +m, 0, 0); return t.toISOString(); };
      for (const [i, p] of plan.entries()) await api.org("POST", "/visits", { user_id: me.id, company_id: p.id, planned_at: at(["10:00", "11:30", "14:30", "16:00"][i]), status: "planned" });
      $("rd-plan").textContent = "Added to the plan";
    } catch (err) { $("rd-plan").disabled = false; errorLine(card, err.message); }
  };
}

function inviteScreen() {
  page(`<div class="card">
    <p class="text-subheading">Invite your team</p>
    <p class="t-help mt-1">One email per line. Each person gets a link to join; send it to them by email or WhatsApp.</p>
    <form id="iv-form" class="mt-4 space-y-3" novalidate>
      <div><label class="label" for="iv-emails">Work emails</label><textarea id="iv-emails" class="input min-h-24" rows="4" placeholder="ravi@company.com"></textarea></div>
      <div><label class="label" for="iv-role">They join as</label><select id="iv-role" class="select"><option value="member">Rep</option><option value="manager">Manager</option><option value="admin">Admin</option></select></div>
      <p class="form-error text-label text-danger-ink" role="alert"></p>
      <button class="btn btn-primary w-full">Create invitation links</button>
    </form>
    <div id="iv-out" class="mt-4"></div>
    <div class="mt-4 text-center"><button class="t-help underline" id="iv-done">Done, go to the CRM</button></div>
  </div>`);
  const form = $("iv-form");
  $("iv-done").onclick = () => location.reload();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const emails = [...new Set($("iv-emails").value.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
    const bad = emails.filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (!emails.length) return errorLine(form, "Add at least one email.");
    if (bad.length) return errorLine(form, `Check ${bad.join(", ")}.`);
    busy(form, true); errorLine(form, "");
    const out = [];
    for (const email of emails) {
      try { const r = await api.org("POST", "/invitations", { email, role: $("iv-role").value }); out.push({ email, link: `${location.origin}${location.pathname}?invite=${encodeURIComponent(r.token)}` }); }
      catch (err) { out.push({ email, error: err.message }); }
    }
    busy(form, false); $("iv-emails").value = "";
    $("iv-out").innerHTML = `<ul class="space-y-2">${out.map((o) => `<li class="text-ui"><p class="font-medium">${esc(o.email)}</p>${o.error ? `<p class="text-danger-ink">${esc(o.error)}</p>`
      : `<div class="mt-1 flex gap-2"><input class="input h-8 flex-1 font-mono text-caption" readonly value="${esc(o.link)}" aria-label="Invitation link for ${esc(o.email)}"><button class="btn btn-secondary btn-sm" data-copy="${esc(o.link)}">Copy</button></div>`}</li>`).join("")}</ul>`;
    $("iv-out").querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => { await navigator.clipboard?.writeText(b.dataset.copy).catch(() => {}); b.textContent = "Copied"; }));
  };
}
