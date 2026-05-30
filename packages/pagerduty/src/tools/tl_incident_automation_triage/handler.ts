import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { IncidentAutomationTriageInput } from "./schema.js";
import type { IncidentAutomationTriageParams } from "./types.js";
import type {
  IncidentContext,
  AutomationAction,
  AnnotatedWorkflow,
  RunbookReadiness,
  IncidentResponse,
  ActionsResponse,
  ActionDetailResponse,
  WorkflowsResponse,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIncident(ctx: ToolContext<PagerDutyClient>, incidentId: string): Promise<IncidentResponse> {
  return ctx.provider.get<IncidentResponse>(`/incidents/${incidentId}`);
}

async function fetchActions(ctx: ToolContext<PagerDutyClient>): Promise<ActionsResponse> {
  return ctx.provider.get<ActionsResponse>("/automation_actions/actions", { limit: "100" });
}

async function fetchActionDetail(ctx: ToolContext<PagerDutyClient>, actionId: string): Promise<ActionDetailResponse> {
  return ctx.provider.get<ActionDetailResponse>(`/automation_actions/actions/${actionId}`);
}

async function fetchWorkflows(ctx: ToolContext<PagerDutyClient>): Promise<WorkflowsResponse> {
  return ctx.provider.get<WorkflowsResponse>("/incident_workflows", { limit: "50" });
}

// ─── Transform helpers ────────────────────────────────────────────

function extractIncidentContext(
  incident: IncidentResponse["incident"],
  serviceNameOverride: string | undefined,
): IncidentContext {
  return {
    id: incident.id,
    title: incident.title,
    status: incident.status,
    urgency: incident.urgency,
    service_id: incident.service.id,
    service_name: serviceNameOverride ?? incident.service.summary,
    escalation_policy_id: incident.escalation_policy.id,
    teams: incident.teams,
    created_at: incident.created_at,
  };
}

function filterActionsByService(
  actions: AutomationAction[],
  serviceName: string,
): { matchedActions: AutomationAction[]; fallbackApplied: boolean } {
  const lower = serviceName.toLowerCase();
  const filtered = actions.filter(
    (a) => a.name.toLowerCase().includes(lower) || a.description.toLowerCase().includes(lower),
  );
  if (filtered.length > 0) return { matchedActions: filtered, fallbackApplied: false };
  return { matchedActions: actions, fallbackApplied: true };
}

function sortActions(actions: AutomationAction[]): AutomationAction[] {
  return [...actions].sort((a, b) => {
    if (a.last_run_at === null && b.last_run_at === null) return a.name.localeCompare(b.name);
    if (a.last_run_at === null) return 1;
    if (b.last_run_at === null) return -1;
    const cmp = b.last_run_at.localeCompare(a.last_run_at);
    return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
  });
}

function filterWorkflowsByService(
  workflows: WorkflowsResponse["incident_workflows"],
  serviceName: string,
): { matchedWorkflows: WorkflowsResponse["incident_workflows"]; workflowFallbackApplied: boolean } {
  const lower = serviceName.toLowerCase();
  const filtered = workflows.filter(
    (w) => w.name.toLowerCase().includes(lower) || w.description.toLowerCase().includes(lower),
  );
  if (filtered.length > 0) return { matchedWorkflows: filtered, workflowFallbackApplied: false };
  return { matchedWorkflows: workflows, workflowFallbackApplied: true };
}

function sortWorkflows(
  workflows: WorkflowsResponse["incident_workflows"],
): WorkflowsResponse["incident_workflows"] {
  return [...workflows].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

function annotateWorkflows(
  workflows: WorkflowsResponse["incident_workflows"],
): AnnotatedWorkflow[] {
  return workflows.map((w) => ({
    ...w,
    staleness_label: Date.now() - Date.parse(w.updated_at) < 86_400_000 ? "RECENT" : ("STALE" as const),
  }));
}

function computeRunbookReadiness(
  rankedActions: AutomationAction[],
  annotatedWorkflows: AnnotatedWorkflow[],
): RunbookReadiness {
  const top = rankedActions[0];
  const runbook_ready =
    rankedActions.length > 0 && top !== undefined && top.runner_id !== null && top.runner_id !== undefined;
  const last_run_age_hours =
    top?.last_run_at != null
      ? Math.floor((Date.now() - Date.parse(top.last_run_at)) / 3_600_000)
      : null;
  return { runbook_ready, last_run_age_hours, action_count: rankedActions.length, workflow_count: annotatedWorkflows.length };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatIncidentContextKV(ctx: IncidentContext): string {
  const teamsStr = ctx.teams.length > 0 ? ctx.teams.map((t) => t.summary).join(", ") : "none";
  return [
    `Title: ${ctx.title}`,
    `Status: ${ctx.status}`,
    `Urgency: ${ctx.urgency}`,
    `Service: ${ctx.service_name} (${ctx.service_id})`,
    `Escalation Policy: ${ctx.escalation_policy_id}`,
    `Teams: ${teamsStr}`,
    `Created: ${ctx.created_at}`,
  ].join("\n");
}

function formatTopRunbookDetailKV(action: AutomationAction | null): string {
  if (action === null) return "No automation actions available.";
  return [
    `ID: ${action.id}`,
    `Name: ${action.name}`,
    `Type: ${action.type}`,
    `Runner ID: ${action.runner_id ?? "N/A"}`,
    `Last Run: ${action.last_run_at ?? "N/A"}`,
    `Description: ${action.description}`,
  ].join("\n");
}

interface HintsParams {
  fallbackApplied: boolean;
  rankedActions: AutomationAction[];
  enrichedTopAction: AutomationAction | null;
  runbookReadiness: RunbookReadiness;
  workflowFallbackApplied: boolean;
  annotatedWorkflows: AnnotatedWorkflow[];
  incidentContext: IncidentContext;
  degraded: string[];
}

function buildHints(p: HintsParams): string[] {
  const hints: string[] = [
    "Automation action types: process_automation = Runbook Process Automation runner, script = inline shell or Python script",
    "Incident workflow staleness: RECENT = updated within last 24h, STALE = not updated in over 24h",
    "RUNBOOK mode ranks automation actions by most recently run; WORKFLOW_STATUS mode ranks workflows by most recently updated",
    "Actions with runner_id = null cannot be invoked until a runner is assigned",
  ];
  if (p.fallbackApplied) {
    hints.push(`No automation actions matched service name '${p.incidentContext.service_name}'. Showing all available actions as fallback.`);
  }
  if (p.rankedActions.length === 0) {
    hints.push("No automation actions found in this account. Verify AutomationAction configuration and runner connectivity.");
  }
  if (p.enrichedTopAction !== null && (p.enrichedTopAction.runner_id === null || p.enrichedTopAction.runner_id === undefined)) {
    hints.push("Top action has no runner assigned. Assign an active runner before invoking this action.");
  }
  if (p.runbookReadiness.last_run_age_hours !== null && p.runbookReadiness.last_run_age_hours > 168) {
    hints.push(`Top action was last run ${p.runbookReadiness.last_run_age_hours}h ago. Verify it still applies to the current incident context before invoking.`);
  }
  if (p.workflowFallbackApplied) {
    hints.push(`No incident workflows matched service name '${p.incidentContext.service_name}'. Showing all available workflows as fallback.`);
  }
  if (p.annotatedWorkflows.length === 0) {
    hints.push("No incident workflows found. Create and configure workflows for automated incident response.");
  }
  if (p.incidentContext.urgency === "high") {
    hints.push("High urgency incident: prioritize actions with runner_id assigned and recent last_run_at for fastest invocation path.");
  }
  if (p.degraded.length > 0) {
    hints.push(`Partial data: ${p.degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const incidentAutomationTriageHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as IncidentAutomationTriageParams;
  validateRequiredString(params.incident_id, "incident_id");
  const mode = params.mode;

  // Phase 1: parallel calls (c1, c2, c4)
  const [r1, r2, r4] = await Promise.allSettled([
    fetchIncident(ctx, params.incident_id),
    fetchActions(ctx),
    fetchWorkflows(ctx),
  ]);

  if (r1.status === "rejected") throw r1.reason;

  const actions = r2.status === "fulfilled" ? r2.value.actions : [];
  const workflows = r4.status === "fulfilled" ? r4.value.incident_workflows : [];
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("AutomationAction");
  if (r4.status === "rejected") degraded.push("IncidentWorkflow");

  // Transformation steps t1–t4
  const incidentContext = extractIncidentContext(r1.value.incident, params.service_name_override);
  const { matchedActions, fallbackApplied } = filterActionsByService(actions, incidentContext.service_name);
  const rankedActions = sortActions(matchedActions);

  if (actions.length === 0 && degraded.length === 0) {
    throw noDataError("AutomationAction", `incident ${params.incident_id}`);
  }

  // Phase 2: c3 — fetch top action detail (depends on c1, c2)
  let enrichedTopAction: AutomationAction | null = rankedActions[0] ?? null;
  if (rankedActions.length > 0) {
    try {
      const detail = await fetchActionDetail(ctx, rankedActions[0]!.id);
      enrichedTopAction = { ...rankedActions[0]!, ...detail.action };
    } catch {
      // ENRICHMENT failure: use c2 list data (already set above)
    }
  }

  // Transformation steps t5–t8
  const { matchedWorkflows, workflowFallbackApplied } = filterWorkflowsByService(workflows, incidentContext.service_name);
  const rankedWorkflows = sortWorkflows(matchedWorkflows);
  const annotatedWorkflows = annotateWorkflows(rankedWorkflows);
  const runbookReadiness = computeRunbookReadiness(rankedActions, annotatedWorkflows);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Triage for incident ${params.incident_id}: ${incidentContext.title} | urgency=${incidentContext.urgency} | service=${incidentContext.service_name} | mode=${mode}`;

  const shownActions = rankedActions.slice(0, maxResults);
  const actionRows: Record<string, string>[] = shownActions.map((a) => ({
    "Name": a.name,
    "Type": a.type,
    "Last Run": a.last_run_at ?? "N/A",
    "Runner ID": a.runner_id ?? "N/A",
  }));

  const shownWorkflows = annotatedWorkflows.slice(0, maxResults);
  const wfRows: Record<string, string>[] = shownWorkflows.map((w) => ({
    "Name": w.name,
    "Status": w.staleness_label,
    "Updated": w.updated_at,
    "Description": w.description,
  }));

  const section1 = `## Incident Context\n${formatIncidentContextKV(incidentContext)}`;
  const section2 = `## Available Runbooks (${shownActions.length} of ${rankedActions.length})\n${formatCSV(["Name", "Type", "Last Run", "Runner ID"], actionRows)}`;
  const section3 = `## Top Runbook Detail\n${formatTopRunbookDetailKV(enrichedTopAction)}`;
  const section4 = `## Incident Workflows (${shownWorkflows.length} of ${annotatedWorkflows.length})\n${formatCSV(["Name", "Status", "Updated", "Description"], wfRows)}`;
  const content = `${contextLine}\n\n${section1}\n\n${section2}\n\n${section3}\n\n${section4}`;

  const totalItems = rankedActions.length + annotatedWorkflows.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownActions.length + shownWorkflows.length, 0,
  );

  const hints = buildHints({
    fallbackApplied, rankedActions, enrichedTopAction,
    runbookReadiness, workflowFallbackApplied,
    annotatedWorkflows, incidentContext, degraded,
  });

  return { content: trimmed, hints, pagination };
};

void IncidentAutomationTriageInput;
