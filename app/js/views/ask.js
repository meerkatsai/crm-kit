import * as st from "../store.js";
import * as ai from "../ai.js";
import { esc, I } from "../ui.js";

let busy = false;
const SUGGEST = ["Which deals need my attention this week?", "What did Kaveri promise about the board meeting?", "Who haven't I met on deals in Proposal or later?", "Plan my visits for tomorrow"];

const bubble = (m) => m.role === "user"
  ? `<div class="flex justify-end"><div class="max-w-[85%] rounded-card bg-ink px-4 py-2.5 text-body text-white whitespace-pre-line">${esc(m.text)}</div></div>`
  : `<div class="flex gap-3"><span class="grid size-7 shrink-0 place-items-center rounded-pill border border-line bg-surface text-violet">${I("sparkles", "size-3.5")}</span><div class="max-w-[85%] whitespace-pre-line text-body text-fg-2" ${m.live ? 'id="ask-live"' : ""}>${esc(m.text)}</div></div>`;

export function render() {
  const chat = st.state().chat;
  return `<div class="mx-auto flex h-full max-w-3xl flex-col">
    <div class="mb-4 flex items-end justify-between gap-3"><div><h1 class="t-h3">Ask</h1><p class="t-help mt-1 text-body">Questions answered from your deals, visits and tasks. Claude looks things up with tools and names the deals it used.</p></div>
      ${chat.length ? `<button class="btn btn-quiet btn-sm" data-action="ask-clear">Clear</button>` : ""}</div>
    <div class="flex-1 space-y-4" id="ask-log">${chat.length ? chat.map(bubble).join("") : `<div class="empty"><span class="grid size-10 place-items-center rounded-pill border border-line bg-surface text-violet">${I("sparkles", "size-5")}</span><p class="text-body font-medium">Ask anything about your pipeline</p>
      <div class="mt-2 flex flex-wrap justify-center gap-2">${SUGGEST.map((x) => `<button class="tag hover:border-line-strong" data-action="ask-suggest" data-q="${esc(x)}">${esc(x)}</button>`).join("")}</div></div>`}</div>
    <form class="sticky bottom-0 mt-4 bg-surface pb-1 pt-2" data-submit="ask"><div class="input-group h-11 shadow-subtle">${I("sparkles", "size-4 text-fg-subtle")}<input name="q" id="ask-input" autocomplete="off" placeholder="Ask about deals, visits, people…" aria-label="Question" ${busy ? "disabled" : ""}>
      <button class="btn btn-primary btn-sm" ${busy ? "disabled" : ""}>${I("send", "size-3.5")}Ask</button></div></form></div>`;
}

async function send(question) {
  if (busy || !question.trim()) return;
  const history = [...st.state().chat];
  st.pushChat({ role: "user", text: question });
  st.pushChat({ role: "assistant", text: "Thinking…", live: true });
  busy = true; window.__rerender();
  const r = await ai.ask(question, history, (text) => { const el = document.getElementById("ask-live"); if (el) el.textContent = text; });
  st.replaceLastChat({ role: "assistant", text: r.text });
  busy = false; window.__rerender(); document.getElementById("ask-input")?.focus();
}

export const actions = { "ask-suggest": (el) => send(el.dataset.q), "ask-clear": () => st.clearChat() };
export const submits = { ask: (f) => send(f.q) };
export { send as askQuestion };
