// AI features. Uses the artifact's `sample` capability (Claude) when the viewer grants it,
// with deterministic fallbacks so the app keeps working without it.
// In production these calls map to the Meerkats agent harness: propose → approve → execute.
import * as st from "./store.js";

let samplePromise = null;
export function getSample() {
  if (!samplePromise) {
    samplePromise = (async () => {
      try {
        if (!window.claude?.use) return null;
        return await Promise.race([window.claude.use("sample"), new Promise((r) => setTimeout(() => r(null), 8000))]);
      } catch { return null; }
    })();
  }
  return samplePromise;
}
export async function aiAvailable() { return !!(await getSample()); }

const SYSTEM = `You are the assistant inside a field-sales CRM for an industrial automation supplier in India.
Rules: use ONLY the CRM data given. Never invent people, numbers, dates or promises. Amounts are in Indian rupees.
Be brief and practical for a rep who is driving between plant visits. Today is ${new Date().toDateString()}.`;

async function json(prompt, fallback) {
  const s = await getSample();
  if (!s) return { ...fallback(), _fallback: true };
  try { return await s.json(`${SYSTEM}\n\n${prompt}`, { modelTier: "default" }); }
  catch (e) { if (e?.code === "not_granted") samplePromise = Promise.resolve(null); return { ...fallback(), _fallback: true, _error: e?.code || "error" }; }
}

// ---------- Deal read: the AI's view of the deal + next move ----------
export async function dealRead(d) {
  const ctx = st.dealContext(d);
  return json(
    `Deal data (JSON):\n${JSON.stringify(ctx)}\n\nReturn JSON {"read": string (2 sentences: where the deal stands and why), "next_move": string (one concrete action this week), "risks": string[] (max 3, each grounded in the data)}.`,
    () => ({
      read: `${ctx.stage} for ${ctx.days_in_stage} days at health ${ctx.health}. ${ctx.health_reasons[0] || "No red flags in the data."}`,
      next_move: ctx.next_gate?.missing?.[0] ? `Unblock the next stage: ${ctx.next_gate.missing[0].toLowerCase()}.` : ctx.open_tasks[0] || "Book the next visit.",
      risks: ctx.health_reasons.slice(0, 3),
    }),
  );
}

// ---------- Visit debrief: notes → structured proposals for Human Command ----------
export async function debrief(notes, d) {
  const ctx = d ? st.dealContext(d) : null;
  const contacts = d ? st.state().contacts.filter((c) => c.accountId === d.accountId).map((c) => ({ id: c.id, name: c.name, title: c.title })) : [];
  const stages = st.STAGES.map((s) => s.id).join(", ");
  return json(
    `A rep just finished a customer visit. Visit notes:\n"""${notes}"""\n\nDeal data: ${JSON.stringify(ctx)}\nKnown contacts at the account: ${JSON.stringify(contacts)}\n
Extract ONLY what the notes support. Return JSON:
{"summary": string (2 sentences),
 "tasks": [{"title": string (verb first, max 8 words), "due_in_days": number, "priority": "high"|"medium"|"low"}] (max 4),
 "commitments": [{"text": string, "due_in_days": number}] (promises WE made to the customer),
 "stage_suggestion": one of [${stages}] or null (only if the notes clearly show progress),
 "stakeholders": [{"contact_id": string from known contacts, "role": "champion"|"economic_buyer"|"decision_maker"|"technical_evaluator"|"procurement"|"influencer"|"end_user"|"blocker", "met": boolean}],
 "specs": [{"param": string, "value": string}],
 "follow_up_email": {"to_contact_id": string|null, "subject": string, "body": string (short, no invented dates or prices, signed ${st.me().name.split(" ")[0]})} }`,
    () => {
      const sentences = notes.split(/(?<=[.!?])\s+/).filter(Boolean);
      const tasks = sentences.filter((s) => /\b(send|share|call|book|schedule|follow|check|confirm)\b/i.test(s)).slice(0, 3)
        .map((s) => ({ title: s.replace(/^(I|We)\s+(will|'ll)\s+/i, "").slice(0, 60), due_in_days: 2, priority: "medium" }));
      return { summary: sentences.slice(0, 2).join(" ") || notes.slice(0, 160), tasks, commitments: [], stage_suggestion: null, stakeholders: [], specs: [],
        follow_up_email: { to_contact_id: null, subject: `Thanks for today: next steps`, body: `Hi,\n\nThanks for your time today. Summary of what we discussed:\n- ${sentences.slice(0, 3).join("\n- ")}\n\nI'll follow up on the open points.\n\nBest,\n${st.me().name.split(" ")[0]}` } };
    },
  );
}

/** Turns a debrief into staged approvals (nothing is applied until the rep approves). */
export function stageDebrief(r, d) {
  const A = st.state().settings.agents;
  const add = (x) => st.stage_approval({ dealId: d?.id || null, ...x });
  const plus = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA");
  const made = [];
  if (r.tasks?.length) made.push(add({ type: "tasks", agent: "Post-meeting analysis", confidence: 0.85, title: `${r.tasks.length} follow-up task${r.tasks.length > 1 ? "s" : ""} from the visit`, reason: r.summary,
    payload: { tasks: r.tasks.map((t) => ({ title: t.title, due: plus(t.due_in_days ?? 2), priority: t.priority })) } }));
  if (r.commitments?.length && d) made.push(add({ type: "commitments", agent: "Post-meeting analysis", confidence: 0.8, title: `${r.commitments.length} promise${r.commitments.length > 1 ? "s" : ""} made to the customer`, reason: "Tracked until kept",
    payload: { items: r.commitments.map((c) => ({ text: c.text, due: plus(c.due_in_days ?? 3) })) } }));
  if (A.crm !== "off" && d && r.stage_suggestion && r.stage_suggestion !== d.stage && st.stage(r.stage_suggestion))
    made.push(add({ type: "stage_change", agent: "CRM update", confidence: 0.7, title: `Move to ${st.stage(r.stage_suggestion).name}`, reason: "Suggested from the visit notes", payload: { to: r.stage_suggestion } }));
  for (const s of r.stakeholders || []) {
    if (A.crm === "off" || !d || !st.contact(s.contact_id)) continue;
    const cur = d.stakeholders.find((x) => x.contactId === s.contact_id);
    if (cur && cur.role === s.role) continue;
    made.push(add({ type: "stakeholder", agent: "Post-meeting analysis", confidence: 0.75, title: `${st.contact(s.contact_id).name} as ${st.ROLE_LABEL[s.role] || s.role}`, reason: "Mentioned in the visit", payload: { contactId: s.contact_id, role: s.role } }));
  }
  for (const sp of r.specs || []) if (d) st.addSpec(d.id, sp.param, sp.value, "Visit notes");
  if (A.followup !== "off" && r.follow_up_email?.body) {
    const champ = d && (d.stakeholders.find((x) => x.role === "champion") || d.stakeholders[0]);
    const c = (r.follow_up_email.to_contact_id && st.contact(r.follow_up_email.to_contact_id)) || (champ && st.contact(champ.contactId));
    made.push(add({ type: "email", agent: "Follow-up writer", confidence: 0.85, title: `Follow-up email${c ? ` to ${c.name}` : ""}`, reason: "Drafted from the visit notes. Nothing is sent until you approve.",
      payload: { to: c?.email || "", subject: r.follow_up_email.subject, body: r.follow_up_email.body } }));
  }
  return made;
}

// ---------- Voice / quick command: transcript → intent ----------
export async function parseCommand(text) {
  const s = st.state();
  const deals = st.scope(s.deals).map((d) => ({ id: d.id, name: d.name }));
  return json(
    `A sales rep said: """${text}"""\nTheir deals: ${JSON.stringify(deals)}\nStages: ${st.STAGES.map((x) => `${x.id}=${x.name}`).join(", ")}\n
Map it to ONE action. Return JSON {"intent": "add_note"|"create_task"|"move_stage"|"log_visit"|"ask"|"unsupported", "deal_id": string|null, "text": string, "due_in_days": number|null, "stage": string|null, "confirm_line": string (what you will do, one short sentence)}.
Use "ask" for questions. Never guess a deal if none is named; leave deal_id null.`,
    () => {
      const t = text.toLowerCase();
      const dm = deals.find((d) => t.includes(d.name.split(":")[0].toLowerCase().split(" ")[0]));
      const intent = /\?$|^(what|which|how|who|when)\b/.test(t) ? "ask" : /\b(remind|task|todo|follow up)\b/.test(t) ? "create_task" : /\bmove\b.*\bto\b/.test(t) ? "move_stage" : "add_note";
      const sm = st.STAGES.find((x) => t.includes(x.name.toLowerCase()) || t.includes(x.id));
      return { intent, deal_id: dm?.id || null, text, due_in_days: /tomorrow/.test(t) ? 1 : 2, stage: sm?.id || null,
        confirm_line: intent === "ask" ? "Answer your question" : `${intent.replace("_", " ")}${dm ? ` on ${dm.name}` : ""}` };
    },
  );
}

// ---------- Follow-up draft for a deal ----------
export async function followUp(d) {
  const ctx = st.dealContext(d);
  const champ = d.stakeholders.find((x) => x.role === "champion") || d.stakeholders[0];
  const c = champ && st.contact(champ.contactId);
  const r = await json(
    `Deal data: ${JSON.stringify(ctx)}\nWrite a short follow-up email to ${c?.name || "the main contact"} that moves the deal to its next step. No invented dates, prices or commitments.
Return JSON {"subject": string, "body": string (max 120 words, signed ${st.me().name.split(" ")[0]})}.`,
    () => ({ subject: `${ctx.account}: next steps`, body: `Hi ${c?.name.split(" ")[0] || "there"},\n\nFollowing up on ${ctx.name}. ${ctx.next_gate?.missing?.[0] ? `To move forward we need: ${ctx.next_gate.missing[0].toLowerCase()}.` : "Could we lock in the next step this week?"}\n\nBest,\n${st.me().name.split(" ")[0]}` }),
  );
  return { ...r, to: c?.email || "", toName: c?.name || "" };
}

// ---------- Ask: grounded chat with page tools over the CRM ----------
const TOOLS = () => [
  { name: "list_deals", description: "List deals visible to the user with stage, value (INR), health and owner.", inputSchema: { type: "object", properties: {} },
    execute: () => st.scope(st.state().deals).map((d) => ({ id: d.id, name: d.name, stage: st.stage(d.stage).name, value_inr: Math.round(st.dealValue(d)), health: st.health(d).score, owner: st.user(d.ownerId).name, close: d.closeDate })) },
  { name: "get_deal", description: "Full context for one deal: stakeholders, specs, trials, plan, quotes, promises, memory, recent events, next stage gate.", inputSchema: { type: "object", properties: { deal_id: { type: "string" } }, required: ["deal_id"] },
    execute: ({ deal_id }) => { const d = st.deal(deal_id); if (!d) throw new Error("No such deal"); return st.dealContext(d); } },
  { name: "list_tasks", description: "Open tasks for the user (or team for managers), with due date and deal.", inputSchema: { type: "object", properties: {} },
    execute: () => st.scope(st.state().tasks).filter((t) => t.status === "open").map((t) => ({ title: t.title, due: t.due, deal: st.deal(t.dealId)?.name, owner: st.user(t.ownerId).name })) },
  { name: "list_visits", description: "Planned and completed field visits with account, site, time and purpose.", inputSchema: { type: "object", properties: {} },
    execute: () => st.scope(st.state().visits).map((v) => ({ account: st.account(v.accountId).name, site: st.site(v.accountId, v.siteId)?.name, start: v.start, status: v.status, purpose: v.purpose, notes: v.notes || "" })) },
];

export async function ask(question, history, onText) {
  const s = await getSample();
  if (!s) {
    const q = question.toLowerCase();
    const hits = st.scope(st.state().deals).filter((d) => q.split(/\W+/).some((w) => w.length > 3 && d.name.toLowerCase().includes(w)));
    const text = hits.length ? `Claude isn't available in this view, so here are the matching deals:\n${hits.map((d) => `• ${d.name}: ${st.stage(d.stage).name}, health ${st.health(d).score}`).join("\n")}`
      : "Claude isn't available in this view. Open the app on claude.ai and allow it to use Claude to get answers.";
    onText?.(text); return { text, fallback: true };
  }
  const msgs = [...history.slice(-8).map((m) => ({ role: m.role, content: m.text })), { role: "user", content: `${SYSTEM}\nUse the tools to look things up. Cite deal names. Question: ${question}` }];
  try {
    const r = await s(msgs, { tools: TOOLS(), modelTier: "default", cache: false, onText: ({ text }) => onText?.(text) });
    return { text: r.text };
  } catch (e) {
    const text = e?.code === "rate_limited" ? "Too many questions at once. Try again in a minute." : "Couldn't get an answer just now.";
    onText?.(text); return { text, error: true };
  }
}

// ---------- Morning briefing text (spoken with tts) ----------
export function briefingText() {
  const s = st.state(); const t = st.today();
  const visits = st.scope(s.visits).filter((v) => v.start.slice(0, 10) === t && v.status !== "done").sort((a, b) => a.start.localeCompare(b.start));
  const due = st.scope(s.tasks).filter((x) => x.status === "open" && x.due <= t);
  const risky = st.scope(s.deals).filter((d) => st.health(d).tone === "danger");
  const pend = s.approvals.filter((a) => a.status === "pending" && (a.queue === "mine" || st.isManager())).length;
  const parts = [`Good morning ${st.me().name.split(" ")[0]}.`];
  parts.push(visits.length ? `You have ${visits.length} visit${visits.length > 1 ? "s" : ""} today. First, ${st.account(visits[0].accountId).name} at ${new Date(visits[0].start).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}: ${visits[0].purpose}.` : "No visits are planned today.");
  if (due.length) parts.push(`${due.length} task${due.length > 1 ? "s are" : " is"} due, starting with: ${due[0].title}.`);
  if (risky.length) parts.push(`${risky.map((d) => d.name.split(":")[0]).join(" and ")} ${risky.length > 1 ? "are" : "is"} at risk: ${st.health(risky[0]).reasons[0]?.toLowerCase() || "check the deal"}.`);
  if (pend) parts.push(`${pend} item${pend > 1 ? "s wait" : " waits"} for your approval.`);
  return parts.join(" ");
}
