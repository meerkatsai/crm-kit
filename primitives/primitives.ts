/* ============================================================================
   AI CRM Lite: application primitives (TypeScript + Zod)
   Mirrors schema.sql. Sections:
     1. Enums & rows      2. Lead context (grounding)   3. Backend actions
     4. LLM port          5. AI feature contracts (x5)   6. Feature runner
     7. Voice intents + confirmation state machine       8. UI surface map
   Framework-agnostic: wire `CrmActions` to Supabase/Neon/Prisma and `LlmPort` to any model.
   ========================================================================== */
import { z } from "zod";

/* ---------------------------------------------------------------- 1. Enums & rows */
export const USER_ROLES = ["admin", "manager", "rep"] as const;
export const LEAD_STATUSES = ["new", "contacted", "qualified", "proposal", "negotiation", "won", "onboarding", "onboarded", "lost"] as const;
export const LEAD_PRIORITIES = ["low", "medium", "high"] as const;
export const LEAD_SOURCES = ["website", "referral", "outbound", "event", "partner", "ads", "import", "other"] as const;
export const TASK_STATUSES = ["open", "in_progress", "done", "cancelled"] as const;
export const ORIGINS = ["manual", "ai", "voice", "import", "system"] as const;
export const SUGGESTION_TYPES = ["ask_crm", "follow_up", "next_best_action", "task_generator", "risk_alert"] as const;
export const ACTIVITY_TYPES = [
  "lead_created", "lead_updated", "status_changed", "note_added", "task_created", "task_completed",
  "task_created_from_ai", "lead_created_by_voice", "lead_updated_by_voice", "note_added_by_voice", "task_created_by_voice",
  "email_sent", "call_logged", "meeting_held", "inbound_reply",
] as const;
export const RISK_SIGNALS = ["no_recent_activity", "no_next_step", "stalled_status", "repeated_follow_up_no_response", "onboarding_incomplete", "overdue_tasks"] as const;

export type UserRole = (typeof USER_ROLES)[number];
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export type LeadPriority = (typeof LEAD_PRIORITIES)[number];
export type LeadSource = (typeof LEAD_SOURCES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type Origin = (typeof ORIGINS)[number];
export type SuggestionType = (typeof SUGGESTION_TYPES)[number];
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type RiskSignal = (typeof RISK_SIGNALS)[number];
export type UUID = string;
export type ISODate = string;

export interface User { id: UUID; name: string; email: string; role: UserRole; created_at: ISODate }
export interface Lead {
  id: UUID; full_name: string; company_name: string | null; email: string | null; phone: string | null;
  source: LeadSource; status: LeadStatus; priority: LeadPriority; owner_user_id: UUID | null; created_at: ISODate;
  deal_value_usd: number | null; status_changed_at: ISODate; created_via: Origin; custom_fields: Record<string, unknown>; updated_at: ISODate;
}
export interface LeadNote { id: UUID; lead_id: UUID; note_text: string; created_by: UUID | null; created_at: ISODate; origin: Origin }
export interface Task { id: UUID; lead_id: UUID; task_title: string; due_date: string | null; status: TaskStatus; assigned_to: UUID | null; created_at: ISODate; origin: Origin; reason: string | null }
export interface AiSuggestion { id: UUID; lead_id: UUID; suggestion_type: SuggestionType; content: string; payload: unknown; question: string | null; model: string | null; created_at: ISODate }
export interface Activity { id: UUID; lead_id: UUID; activity_type: ActivityType; description: string; created_at: ISODate; actor_user_id: UUID | null; meta: Record<string, unknown> }

/** Form schema for "Add lead" (prompt 1, screen 5). Also used to validate voice extraction. */
export const LeadInput = z.object({
  full_name: z.string().min(2),
  company_name: z.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  source: z.enum(LEAD_SOURCES).default("other"),
  status: z.enum(LEAD_STATUSES).default("new"),
  priority: z.enum(LEAD_PRIORITIES).default("medium"),
  owner_user_id: z.string().uuid().optional(),
  deal_value_usd: z.number().nonnegative().optional(),
  custom_fields: z.record(z.unknown()).optional(),
});
export type LeadInput = z.infer<typeof LeadInput>;

export const TaskInput = z.object({
  lead_id: z.string().uuid(),
  task_title: z.string().min(2).max(120),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  assigned_to: z.string().uuid().optional(),
  reason: z.string().optional(),
});
export type TaskInput = z.infer<typeof TaskInput>;

/* ------------------------------------------------- 2. Lead context: the grounding pack */
/** Exact shape returned by SQL get_lead_context(lead_id). Every AI feature reads ONLY this. */
export interface LeadSignals {
  lead_id: UUID; is_open: boolean; days_since_last_activity: number; days_in_status: number;
  open_tasks: number; overdue_tasks: number; outreach_since_last_reply: number; onboarding_incomplete: boolean;
  risk_signals: RiskSignal[]; heuristic_risk: "low" | "medium" | "high";
}
export interface LeadContext {
  lead: Lead & { owner: { id: UUID; name: string; email: string } | null };
  signals: LeadSignals;
  notes: Pick<LeadNote, "id" | "note_text" | "created_at">[];
  tasks: Pick<Task, "id" | "task_title" | "due_date" | "status" | "origin">[];
  activities: Pick<Activity, "activity_type" | "description" | "created_at">[];
  previous_ai: Pick<AiSuggestion, "suggestion_type" | "content" | "created_at">[];
  generated_at: ISODate;
}

/** Renders the context as compact, citable lines. IDs ([N1], [T2], [A3]) let outputs cite evidence. */
export function contextToEvidence(ctx: LeadContext): { text: string; ids: Set<string> } {
  const ids = new Set<string>();
  const L = ctx.lead;
  const line = (id: string, s: string) => (ids.add(id), `[${id}] ${s}`);
  const parts = [
    `LEAD: ${L.full_name}${L.company_name ? ` · ${L.company_name}` : ""} | status=${L.status} (for ${ctx.signals.days_in_status}d) | priority=${L.priority}` +
      ` | source=${L.source} | owner=${L.owner?.name ?? "unassigned"}${L.deal_value_usd != null ? ` | value=$${L.deal_value_usd}` : ""}`,
    `SIGNALS: days_since_last_activity=${ctx.signals.days_since_last_activity}, open_tasks=${ctx.signals.open_tasks}, overdue_tasks=${ctx.signals.overdue_tasks}, ` +
      `outreach_since_last_reply=${ctx.signals.outreach_since_last_reply}, flags=[${ctx.signals.risk_signals.join(", ")}]`,
    "NOTES:", ...ctx.notes.map((n, i) => line(`N${i + 1}`, `${n.created_at.slice(0, 10)} ${n.note_text}`)),
    "TASKS:", ...ctx.tasks.map((t, i) => line(`T${i + 1}`, `${t.status} | ${t.task_title}${t.due_date ? ` | due ${t.due_date}` : ""}`)),
    "ACTIVITIES:", ...ctx.activities.map((a, i) => line(`A${i + 1}`, `${a.created_at.slice(0, 10)} ${a.activity_type}: ${a.description}`)),
    "PREVIOUS AI OUTPUTS:", ...ctx.previous_ai.map((p) => `- ${p.suggestion_type} (${p.created_at.slice(0, 10)}): ${p.content.slice(0, 200)}`),
  ];
  return { text: parts.join("\n"), ids };
}

/* ---------------------------------------------------------------- 3. Backend actions */
/** The 10 actions named in prompt 2, plus [+] extras the later prompts imply. */
export interface CrmActions {
  createLead(input: LeadInput, opts?: { origin?: Origin; actorId?: UUID }): Promise<Lead>;
  updateLead(id: UUID, patch: Partial<LeadInput>, opts?: { origin?: Origin }): Promise<Lead>; // origin=voice → `set local crm.origin='voice'`
  listLeads(q?: { search?: string; status?: LeadStatus[]; priority?: LeadPriority[]; ownerId?: UUID; limit?: number; cursor?: string }): Promise<{ rows: (Lead & { owner_name: string | null })[]; next?: string }>;
  getLead(id: UUID): Promise<(Lead & { owner_name: string | null }) | null>;
  createNote(leadId: UUID, text: string, opts?: { origin?: Origin; actorId?: UUID }): Promise<LeadNote>; // trigger → activity
  listNotes(leadId: UUID): Promise<LeadNote[]>;
  createTask(input: TaskInput, opts?: { origin?: Origin }): Promise<Task>; // trigger → activity typed by origin
  listTasks(leadId: UUID): Promise<Task[]>;
  createActivity(leadId: UUID, type: ActivityType, description: string, meta?: Record<string, unknown>): Promise<Activity>;
  saveSuggestion(s: Omit<AiSuggestion, "id" | "created_at">): Promise<AiSuggestion>;
  // [+] extras
  updateTaskStatus(taskId: UUID, status: TaskStatus): Promise<Task>;
  listActivities(leadId: UUID, limit?: number): Promise<Activity[]>;
  listSuggestions(leadId: UUID, type?: SuggestionType): Promise<AiSuggestion[]>;
  getLeadContext(leadId: UUID): Promise<LeadContext>; // SQL get_lead_context
  getDashboard(): Promise<DashboardData>;
  findLeadsByName(name: string, limit?: number): Promise<Pick<Lead, "id" | "full_name" | "company_name">[]>; // voice disambiguation
  listUsers(): Promise<User[]>;
}
export interface DashboardData {
  kpis: { total_leads: number; high_priority_leads: number; leads_needing_follow_up: number; completed_onboarding: number; open_tasks: number; overdue_tasks: number; pipeline_value_usd: number };
  recent_activity: (Activity & { full_name: string; company_name: string | null; actor_name: string | null })[];
  open_tasks: (Task & { full_name: string })[];
  at_risk: (LeadSignals & { full_name: string })[]; // [+] heuristic_risk = high, for the dashboard Risk card
}

/* ---------------------------------------------------------------- 4. LLM port */
/** Provider-agnostic. Implement with Anthropic or OpenAI JSON mode or tool-calling. Must return JSON. */
export interface LlmPort {
  json(args: { system: string; user: string; temperature?: number; maxTokens?: number }): Promise<unknown>;
  model: string;
}

/* ---------------------------------------------------------------- 5. AI feature contracts */
export const FALLBACK = "Not specified in available CRM data";
export const NOT_ENOUGH_EVIDENCE = "Not enough evidence in available CRM data";
const Evidence = z.array(z.string().regex(/^[NTA]\d+$/)).max(6).describe("IDs of the notes/tasks/activities that support this");

const GROUNDING_RULES = `You are an assistant inside a CRM. Rules:
- Use ONLY the CRM evidence provided. Never invent names, dates, prices, commitments or events.
- If something isn't in the evidence, write "${FALLBACK}".
- Cite supporting evidence IDs (e.g. N1, T2, A3) in the "evidence" fields.
- Be brief and practical; write for a busy sales rep.
- Respond with JSON only, matching the schema described.`;

export const AskCrmOutput = z.object({
  answer: z.string().max(600),
  supporting_detail: z.string().max(240).nullable(),
  evidence: Evidence,
  answerable: z.boolean(),
});
export const FollowUpOutput = z.object({
  lead_state: z.enum(["active", "cold"]),
  email: z.object({ subject: z.string().max(90), body: z.string().max(1200) }),
  whatsapp: z.array(z.string().max(320)).length(2),
  nudges: z.array(z.string().max(90)).length(3),
  evidence: Evidence,
});
export const NextBestActionOutput = z.object({
  primary: z.object({ action: z.string().max(120), why: z.string().max(300), evidence: Evidence }),
  backups: z.array(z.object({ action: z.string().max(120), why: z.string().max(200) })).length(2),
});
export const TaskGeneratorOutput = z.object({
  tasks: z.array(z.object({
    task_title: z.string().max(80),
    reason: z.string().max(200),
    urgency: z.enum(["today", "this_week", "soon"]),
    evidence: Evidence,
  })).max(3),
});
export const RiskAlertOutput = z.object({
  risk_level: z.enum(["low", "medium", "high", "undetermined"]),
  reasons: z.array(z.string().max(200)).max(3),
  attention_now: z.array(z.string().max(160)).max(2),
  signals_used: z.array(z.enum(RISK_SIGNALS)),
  evidence: Evidence,
});

export interface AiFeature<S extends z.ZodTypeAny, I = void> {
  id: SuggestionType;
  title: string;                // section title on Lead Detail
  button: string;               // primary CTA label
  placement: ("lead_detail" | "dashboard")[];
  buildPrompt(ctx: LeadContext, evidence: string, input: I): { system: string; user: string };
  schema: S;
  render(out: z.infer<S>): string;            // → ai_suggestions.content (also what Copy copies)
  postValidate?(out: z.infer<S>, ctx: LeadContext): string | null; // return an error message to reject
  testChecks: string[];         // acceptance criteria from the guide
}

const today = () => new Date().toLocaleDateString("en-CA");

export const askCrm: AiFeature<typeof AskCrmOutput, { question: string }> = {
  id: "ask_crm", title: "Ask CRM", button: "Ask CRM", placement: ["lead_detail"],
  buildPrompt: (_c, ev, { question }) => ({
    system: `${GROUNDING_RULES}\nTask: answer the rep's question about this lead in 1–3 sentences. If the evidence can't answer it, set answerable=false and answer "${FALLBACK}". JSON: {answer, supporting_detail|null, evidence[], answerable}`,
    user: `Today: ${today()}\n\n${ev}\n\nQUESTION: ${question}`,
  }),
  schema: AskCrmOutput,
  render: (o) => o.answer + (o.supporting_detail ? `\n— ${o.supporting_detail}` : ""),
  testChecks: ["Appears on Lead Detail", "Suggested chips visible", "Answers status / next step / summary / onboarding", "Saved as ask_crm"],
};
export const ASK_CRM_CHIPS = ["What is the latest status?", "What should I do next?", "Summarize this lead", "Is onboarding completed?"];

export const followUp: AiFeature<typeof FollowUpOutput> = {
  id: "follow_up", title: "Follow-up Draft", button: "Generate Follow-up Draft", placement: ["lead_detail"],
  buildPrompt: (c, ev) => ({
    system: `${GROUNDING_RULES}\nTask: draft follow-up messages. Classify the lead as "cold" (no activity for 14+ days, or repeated outreach without reply) or "active". ` +
      `Cold → gentle re-engagement. Active → move to the next step. Never state dates, prices or commitments that aren't in the evidence; if details are missing, stay generic but useful. ` +
      `JSON: {lead_state, email:{subject, body}, whatsapp:[2 variants], nudges:[3 one-liners], evidence[]}. Sign off as ${c.lead.owner?.name ?? "the account owner"}.`,
    user: `Today: ${today()}\n\n${ev}`,
  }),
  schema: FollowUpOutput,
  render: (o) => `EMAIL\nSubject: ${o.email.subject}\n\n${o.email.body}\n\nWHATSAPP\n1) ${o.whatsapp[0]}\n2) ${o.whatsapp[1]}\n\nNUDGES\n- ${o.nudges.join("\n- ")}`,
  postValidate: (o, c) => {
    const hasPrice = /\$\s?\d/.test(o.email.body + o.whatsapp.join(" "));
    return hasPrice && c.lead.deal_value_usd == null ? "Draft mentions a price that isn't in the CRM" : null;
  },
  testChecks: ["Email + 2 WhatsApp + 3 nudges", "Short and grounded", "Cold vs active tone", "Saved as follow_up"],
};

export const nextBestAction: AiFeature<typeof NextBestActionOutput> = {
  id: "next_best_action", title: "Next Best Action", button: "Suggest Next Action", placement: ["lead_detail"],
  buildPrompt: (_c, ev) => ({
    system: `${GROUNDING_RULES}\nTask: recommend ONE primary next action a sales rep can do this week, with a short reason grounded in the evidence, then 2 backup actions. ` +
      `JSON: {primary:{action, why, evidence[]}, backups:[{action, why},{action, why}]}`,
    user: `Today: ${today()}\n\n${ev}`,
  }),
  schema: NextBestActionOutput,
  render: (o) => `Next: ${o.primary.action}\nWhy: ${o.primary.why}\n\nBackups:\n1) ${o.backups[0].action} (${o.backups[0].why})\n2) ${o.backups[1].action} (${o.backups[1].why})`,
  testChecks: ["1 primary + 2 backups", "Reasons cite CRM activity", "Saved as next_best_action"],
};

export const taskGenerator: AiFeature<typeof TaskGeneratorOutput> = {
  id: "task_generator", title: "AI Task Generator", button: "Generate Tasks", placement: ["lead_detail"],
  buildPrompt: (c, ev) => ({
    system: `${GROUNDING_RULES}\nTask: suggest up to 3 short, actionable tasks (verb first, ≤8 words) with a reason and urgency (today | this_week | soon). ` +
      `Do NOT duplicate these existing open tasks: ${c.tasks.filter((t) => t.status !== "done").map((t) => `"${t.task_title}"`).join(", ") || "none"}. JSON: {tasks:[{task_title, reason, urgency, evidence[]}]}`,
    user: `Today: ${today()}\n\n${ev}`,
  }),
  schema: TaskGeneratorOutput,
  render: (o) => o.tasks.map((t, i) => `${i + 1}. ${t.task_title} [${t.urgency}] (${t.reason})`).join("\n"),
  postValidate: (o, c) => {
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    const existing = new Set(c.tasks.filter((t) => t.status !== "done").map((t) => norm(t.task_title)));
    return o.tasks.some((t) => existing.has(norm(t.task_title))) ? "Duplicate of an existing open task" : null;
  },
  testChecks: ["≤3 suggestions", "Add as Task writes to tasks (origin=ai)", "Activity task_created_from_ai is logged"],
};
/** Maps AI urgency to a concrete due date when a suggestion is accepted ("Add as Task"). */
export const urgencyToDue = (u: "today" | "this_week" | "soon", from = new Date()): string => {
  const d = new Date(from); d.setDate(d.getDate() + (u === "today" ? 0 : u === "this_week" ? 3 : 10));
  return d.toLocaleDateString("en-CA");
};

export const riskAlert: AiFeature<typeof RiskAlertOutput> = {
  id: "risk_alert", title: "Risk Alert", button: "Analyze Risk", placement: ["lead_detail", "dashboard"],
  buildPrompt: (c, ev) => ({
    system: `${GROUNDING_RULES}\nTask: assess whether this lead is at risk. Allowed signals ONLY: ${RISK_SIGNALS.join(", ")}. ` +
      `The SQL heuristic says "${c.signals.heuristic_risk}" with flags [${c.signals.risk_signals.join(", ")}]. You may adjust it by one level only with cited evidence. ` +
      `If unclear, risk_level="undetermined" and reasons=["${NOT_ENOUGH_EVIDENCE}"]. JSON: {risk_level, reasons[≤3], attention_now[≤2], signals_used[], evidence[]}`,
    user: `Today: ${today()}\n\n${ev}`,
  }),
  schema: RiskAlertOutput,
  render: (o) => `Risk: ${o.risk_level.toUpperCase()}\nWhy:\n- ${o.reasons.join("\n- ")}\nAttention now:\n- ${o.attention_now.join("\n- ")}`,
  postValidate: (o, c) => {
    const rank = { low: 0, medium: 1, high: 2 } as const;
    if (o.risk_level === "undetermined") return null;
    return Math.abs(rank[o.risk_level] - rank[c.signals.heuristic_risk]) > 1 ? "Risk level departs from signals by >1 level" : null;
  },
  testChecks: ["Low/Medium/High label", "Reasons use allowed signals only", "Saved as risk_alert"],
};

export const AI_FEATURES = { ask_crm: askCrm, follow_up: followUp, next_best_action: nextBestAction, task_generator: taskGenerator, risk_alert: riskAlert } as const;

/* ---------------------------------------------------------------- 6. Feature runner */
export class GroundingError extends Error {}

/** One pipeline for every AI feature: context → prompt → LLM → schema → evidence check → persist. */
export async function runFeature<S extends z.ZodTypeAny, I>(
  feature: AiFeature<S, I>, leadId: UUID, input: I,
  deps: { crm: CrmActions; llm: LlmPort; actorId?: UUID; retries?: number },
): Promise<{ output: z.infer<S>; suggestion: AiSuggestion }> {
  const ctx = await deps.crm.getLeadContext(leadId);
  const { text, ids } = contextToEvidence(ctx);
  const { system, user } = feature.buildPrompt(ctx, text, input);
  let lastErr = "";
  for (let attempt = 0; attempt <= (deps.retries ?? 1); attempt++) {
    const raw = await deps.llm.json({ system, user: lastErr ? `${user}\n\nYour previous answer was rejected: ${lastErr}. Fix it.` : user, temperature: 0.2 });
    const parsed = feature.schema.safeParse(raw);
    if (!parsed.success) { lastErr = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "); continue; }
    const cited = JSON.stringify(parsed.data).match(/"[NTA]\d+"/g)?.map((s) => s.slice(1, -1)) ?? [];
    const bogus = cited.filter((c) => !ids.has(c));
    if (bogus.length) { lastErr = `cited evidence that doesn't exist: ${bogus.join(", ")}`; continue; }
    const semantic = feature.postValidate?.(parsed.data, ctx);
    if (semantic) { lastErr = semantic; continue; }
    const suggestion = await deps.crm.saveSuggestion({
      lead_id: leadId, suggestion_type: feature.id, content: feature.render(parsed.data), payload: parsed.data,
      question: (input as { question?: string } | undefined)?.question ?? null, model: deps.llm.model,
    });
    return { output: parsed.data, suggestion };
  }
  throw new GroundingError(`${feature.id} failed validation: ${lastErr}`);
}

/** "Add as Task" from the AI Task Generator. Origin=ai makes the trigger log task_created_from_ai. */
export async function acceptAiTask(crm: CrmActions, leadId: UUID, t: z.infer<typeof TaskGeneratorOutput>["tasks"][number], assignee?: UUID) {
  return crm.createTask({ lead_id: leadId, task_title: t.task_title, due_date: urgencyToDue(t.urgency), assigned_to: assignee, reason: t.reason }, { origin: "ai" });
}

/* ---------------------------------------------------------------- 7. Voice: intents + confirmation */
export const LeadRef = z.object({ lead_id: z.string().uuid().optional(), name_mentioned: z.string().optional() });
export const VoiceIntent = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("add_lead"), fields: LeadInput }),
  z.object({ intent: z.literal("update_lead_status"), lead: LeadRef, status: z.enum(LEAD_STATUSES) }),
  z.object({ intent: z.literal("add_note"), lead: LeadRef, note_text: z.string().min(2) }),
  z.object({ intent: z.literal("create_task"), lead: LeadRef, task_title: z.string().min(2), due_date: z.string().optional() }),
  z.object({ intent: z.literal("unsupported"), reason: z.string() }),
]);
export type VoiceIntent = z.infer<typeof VoiceIntent>;

export const VOICE_PARSE_SYSTEM = `Convert a sales rep's spoken CRM command into JSON.
Supported intents: add_lead, update_lead_status, add_note, create_task. Anything else → {"intent":"unsupported","reason"}.
Extract only what was said; leave unknown fields out. Status must be one of: ${LEAD_STATUSES.join(", ")}.
Resolve relative dates against today's date to YYYY-MM-DD. Output JSON only.`;

/** Explicit state machine: nothing touches the DB before `confirm`. */
export type VoiceState =
  | { s: "idle" }
  | { s: "listening" }
  | { s: "transcribing" }
  | { s: "parsing"; transcript: string }
  | { s: "disambiguating"; transcript: string; intent: VoiceIntent; candidates: { id: UUID; full_name: string; company_name: string | null }[] }
  | { s: "awaiting_confirmation"; transcript: string; intent: VoiceIntent; resolvedLeadId?: UUID }
  | { s: "executing"; intent: VoiceIntent }
  | { s: "done"; message: string; leadId: UUID }
  | { s: "cancelled" }
  | { s: "error"; message: string };

export type VoiceEvent =
  | { t: "start" } | { t: "stop" } | { t: "transcript"; text: string }
  | { t: "parsed"; intent: VoiceIntent; candidates?: { id: UUID; full_name: string; company_name: string | null }[] }
  | { t: "pick_lead"; leadId: UUID } | { t: "edit_field"; intent: VoiceIntent }
  | { t: "confirm" } | { t: "cancel" } | { t: "executed"; message: string; leadId: UUID } | { t: "fail"; message: string };

export function voiceReducer(st: VoiceState, ev: VoiceEvent): VoiceState {
  if (ev.t === "cancel") return { s: "cancelled" };
  if (ev.t === "fail") return { s: "error", message: ev.message };
  switch (st.s) {
    case "idle": case "done": case "cancelled": case "error": return ev.t === "start" ? { s: "listening" } : st;
    case "listening": return ev.t === "stop" ? { s: "transcribing" } : st;
    case "transcribing": return ev.t === "transcript" ? { s: "parsing", transcript: ev.text } : st;
    case "parsing":
      if (ev.t !== "parsed") return st;
      if (ev.intent.intent === "unsupported") return { s: "error", message: ev.intent.reason };
      if (ev.intent.intent !== "add_lead" && !ev.intent.lead.lead_id && (ev.candidates?.length ?? 0) !== 1)
        return { s: "disambiguating", transcript: st.transcript, intent: ev.intent, candidates: ev.candidates ?? [] };
      return { s: "awaiting_confirmation", transcript: st.transcript, intent: ev.intent, resolvedLeadId: ev.candidates?.[0]?.id };
    case "disambiguating": return ev.t === "pick_lead" ? { s: "awaiting_confirmation", transcript: st.transcript, intent: st.intent, resolvedLeadId: ev.leadId } : st;
    case "awaiting_confirmation":
      if (ev.t === "edit_field") return { ...st, intent: ev.intent };
      return ev.t === "confirm" ? { s: "executing", intent: st.intent } : st;
    case "executing": return ev.t === "executed" ? { s: "done", message: ev.message, leadId: ev.leadId } : st;
  }
}

/** Executes a confirmed intent. origin=voice makes triggers log the *_by_voice activity types. */
export async function executeVoiceIntent(crm: CrmActions, intent: VoiceIntent, leadId?: UUID): Promise<{ message: string; leadId: UUID }> {
  switch (intent.intent) {
    case "add_lead": { const l = await crm.createLead(intent.fields, { origin: "voice" }); return { message: `Lead ${l.full_name} created`, leadId: l.id }; }
    case "update_lead_status": { const id = req(leadId); await crm.updateLead(id, { status: intent.status }, { origin: "voice" }); return { message: `Status set to ${intent.status}`, leadId: id }; }
    case "add_note": { const id = req(leadId); await crm.createNote(id, intent.note_text, { origin: "voice" }); return { message: "Note added", leadId: id }; }
    case "create_task": { const id = req(leadId); await crm.createTask({ lead_id: id, task_title: intent.task_title, due_date: intent.due_date }, { origin: "voice" }); return { message: "Task created", leadId: id }; }
    case "unsupported": throw new Error(intent.reason);
  }
}
const req = (id?: UUID) => { if (!id) throw new Error("No lead resolved"); return id; };

/* ---------------------------------------------------------------- 8. UI surface map */
/** Screens → components (class names from the CRM Design Kit) → data → actions. */
export const UI_MAP = {
  login: { components: ["card-elevated", "input", "btn-primary"], data: [], actions: ["auth.signIn"] },
  dashboard: {
    components: ["topbar", "sidebar", "card (KPI ×4)", "timeline (recent activity)", "table (open tasks)", "status (risk)"],
    data: ["v_dashboard_kpis", "v_recent_activity", "tasks(open)", "v_lead_signals(high)"], actions: ["getDashboard"],
  },
  leads_list: {
    components: ["input-group (search)", "btn-secondary (filters)", "table", "status (status chip)", "tag (priority)", "avatar (owner)"],
    data: ["leads + users.name"], actions: ["listLeads"],
  },
  lead_detail: {
    components: ["card (lead info + field rows)", "tabs (Notes | Tasks | Activity)", "textarea + btn-primary (add note)", "modal (create task)", "timeline",
      "card-muted ×5 (AI: Ask CRM, Follow-up, Next Best Action, Task Generator, Risk Alert)", "segmented (follow-up: Email | WhatsApp | Nudges)", "btn-quiet (Copy)"],
    data: ["get_lead_context(lead_id)", "ai_suggestions"], actions: ["getLead", "createNote", "createTask", "updateTaskStatus", "runFeature(*)", "acceptAiTask"],
  },
  add_lead: { components: ["modal or page", "input", "select", "btn-cta"], data: ["users (owner picker)"], actions: ["createLead"] },
  talk_to_crm: {
    components: ["btn-ghost in topbar (Talk to CRM)", "sheet", "mic state pill", "transcript card", "field rows (extracted)", "btn-primary Confirm / btn-secondary Cancel", "toast"],
    data: ["VoiceState"], actions: ["speech-to-text (ElevenLabs)", "llm.json(VOICE_PARSE_SYSTEM)", "findLeadsByName", "executeVoiceIntent"],
  },
} as const;
