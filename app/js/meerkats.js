// Live adapter for the Meerkats backend through the viewer's "crm" connector (artifact `mcp` capability).
// Tool names and argument shapes match the Meerkats CRM MCP server:
//   list_workspaces · crm_lead_stages_list · crm_leads_list · crm_lead_stats · crm_lead_timeline
//   crm_lead_set_stage · crm_lead_log_event · inbox_list · inbox_approve · inbox_reject · knowledge_ask
// Every value returned is the viewer's real data: it is rendered as text, never as HTML.
export const SERVER = "crm";
let mcpP = null;

export function getMcp() {
  if (!mcpP) mcpP = (async () => {
    try { if (!window.claude?.use) return null; return await Promise.race([window.claude.use("mcp"), new Promise((r) => setTimeout(() => r(null), 10000))]); }
    catch { return null; }
  })();
  return mcpP;
}

function unwrap(result) {
  let p = result?.payload ?? result;
  if (typeof p === "string") { try { p = JSON.parse(p); } catch { return p; } }
  if (!p && Array.isArray(result?.content)) { const t = result.content.find((c) => c.type === "text")?.text; try { p = JSON.parse(t); } catch { p = t; } }
  return p;
}
// Meerkats responses wrap data as {success, status, data:{success, data, pagination}}.
const inner = (p) => (p?.data?.data !== undefined ? p.data : p?.data ?? p);

export class LiveError extends Error { constructor(code, message, retryable) { super(message); this.code = code; this.retryable = retryable; } }

async function call(tool, input = {}) {
  const mcp = await getMcp();
  if (!mcp) throw new LiveError("unavailable", "The Meerkats connector isn't available in this view.");
  try {
    const p = unwrap(await mcp.callTool(SERVER, tool, input));
    if (p && p.success === false) throw new LiveError("backend", p.error || p.data?.error || `${tool} failed`);
    return p;
  } catch (e) {
    if (e instanceof LiveError) throw e;
    throw new LiveError(e?.code || "tool_error", e?.message || `${tool} failed`, !!e?.retryable);
  }
}

export const live = {
  workspaces: async () => { const p = await call("list_workspaces"); return { active: p.active_workspace_id, list: p.workspaces || [] }; },
  stages: async (workspace_id) => (inner(await call("crm_lead_stages_list", { workspace_id }))?.data || []).sort((a, b) => a.position - b.position),
  stats: async (workspace_id) => inner(await call("crm_lead_stats", { workspace_id }))?.data || {},
  leads: async (workspace_id, { funnel_stage, search, limit = 25, offset = 0 } = {}) => {
    const r = inner(await call("crm_leads_list", { workspace_id, funnel_stage, search, limit, offset }));
    return { rows: r?.data || [], total: r?.pagination?.total ?? (r?.data || []).length };
  },
  timeline: async (workspace_id, id) => inner(await call("crm_lead_timeline", { workspace_id, id, limit: 30 }))?.data || [],
  setStage: (workspace_id, id, funnel_stage) => call("crm_lead_set_stage", { workspace_id, id, funnel_stage }),
  logEvent: (workspace_id, id, event) => call("crm_lead_log_event", { workspace_id, id, event }),
  inbox: async (workspace_id) => { const p = await call("inbox_list", { workspace_id, status: "pending" }); return p?.data?.items || p?.items || []; },
  approve: (workspace_id, id, edited) => call("inbox_approve", edited ? { workspace_id, id, edited } : { workspace_id, id }),
  reject: (workspace_id, id, reason) => call("inbox_reject", { workspace_id, id, reason }),
  knowledge: async (workspace_id, question) => { const p = await call("knowledge_ask", { workspace_id, question }); return p?.data ?? p; },
};

// The capability manifest the page declares (kept here so it stays in step with the calls above).
export const MANIFEST = { servers: [{ server: SERVER, tools: ["list_workspaces", "crm_lead_stages_list", "crm_lead_stats", "crm_leads_list", "crm_lead_timeline",
  "crm_lead_set_stage", "crm_lead_log_event", "inbox_list", "inbox_approve", "inbox_reject", "knowledge_ask"] }] };
