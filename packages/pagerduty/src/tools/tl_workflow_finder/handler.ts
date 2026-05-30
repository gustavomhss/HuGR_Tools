import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { WorkflowFinderInput } from "./schema.js";
import type { WorkflowFinderParams, IncidentResponse, WorkflowSummary, WorkflowDetail, EnrichedWorkflow } from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchIncident(
  ctx: ToolContext<PagerDutyClient>,
  incidentId: string,
): Promise<IncidentResponse> {
  const response = await ctx.provider.get<{ incident: IncidentResponse }>(
    `/incidents/${incidentId}`,
    {},
  );
  return response.incident;
}

async function fetchIncidentWorkflows(
  ctx: ToolContext<PagerDutyClient>,
  limit: number,
): Promise<WorkflowSummary[]> {
  const queryParams: Record<string, string> = { limit: String(limit) };
  const response = await ctx.provider.get<{ incident_workflows: WorkflowSummary[] }>(
    "/incident_workflows",
    queryParams,
  );
  return response.incident_workflows ?? [];
}

async function fetchWorkflowDetail(
  ctx: ToolContext<PagerDutyClient>,
  workflowId: string,
): Promise<WorkflowDetail> {
  const response = await ctx.provider.get<{ incident_workflow: WorkflowDetail }>(
    `/incident_workflows/${workflowId}`,
    {},
  );
  return response.incident_workflow;
}

// ─── Derive helpers ──────────────────────────────────────────────

function buildIncidentContext(incident: IncidentResponse): string {
  return [
    `ID: ${incident.id}`,
    `Title: ${incident.title}`,
    `Status: ${incident.status}`,
    `Urgency: ${incident.urgency}`,
    `Service: ${incident.service.name}`,
    `Escalation Policy: ${incident.escalation_policy.name}`,
    `Created At: ${incident.created_at}`,
  ].join("\n");
}

function buildDetailSection(workflow: EnrichedWorkflow | undefined): string {
  if (!workflow) return "none available";
  const lines = [
    `ID: ${workflow.id}`,
    `Name: ${workflow.name}`,
    `Description: ${workflow.description}`,
  ];
  if (workflow.steps && workflow.steps.length > 0) {
    lines.push(`Steps: ${workflow.steps.map((s) => s.name).join(" → ")}`);
  }
  if (workflow.triggers && workflow.triggers.length > 0) {
    lines.push(`Triggers: ${workflow.triggers.map((t) => t.type).join(", ")}`);
  }
  return lines.join("\n");
}

function buildContent(
  contextLine: string,
  incidentCtx: string,
  workflowTable: string,
  detailSection: string,
): string {
  return [
    contextLine, "",
    "## Incident Context", incidentCtx, "",
    "## Available Workflows", workflowTable, "",
    "## Recommended Workflow Details", detailSection,
  ].join("\n");
}

function buildHints(
  total: number,
  maxWorkflows: number,
  urgency: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "IncidentWorkflow triggers can be manual (on-demand) or automatic. Only manual-trigger workflows require explicit invocation via POST /incident_workflows/{id}/instances.",
    "To manually invoke a workflow against this incident, call POST /incident_workflows/{workflow_id}/instances with the incident ID in the request body.",
  ];
  if (total === 0) {
    hints.push("No incident workflows found in this account. Create workflows in the PagerDuty UI under Automation > Incident Workflows.");
  }
  if (total > 5) {
    hints.push(`${total} workflows found; top ${maxWorkflows} shown. Use the PagerDuty UI to browse the full catalog.`);
  }
  if (urgency === "high") {
    hints.push("This is a high-urgency incident. Prioritize workflows with 'P1', 'critical', or 'escalate' in their name or description.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const workflowFinderHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WorkflowFinderParams;
  validateRequiredString(params.incident_id, "incident_id");
  const maxWorkflows = params.max_workflows ?? 5;

  // Step 1: Fetch c1 + c2 in parallel (both have no dependencies)
  const [incidentResult, workflowsResult] = await Promise.allSettled([
    fetchIncident(ctx, params.incident_id),
    fetchIncidentWorkflows(ctx, maxWorkflows),
  ]);

  // c1 CRITICAL — raise on failure
  if (incidentResult.status === "rejected") {
    throw incidentResult.reason as Error;
  }
  const incident = incidentResult.value;
  if (!incident) throw noDataError("Incident", `incident ID ${params.incident_id}`);

  // c2 — graceful degradation
  const degraded: string[] = [];
  const allWorkflows = workflowsResult.status === "fulfilled" ? workflowsResult.value : [];
  if (workflowsResult.status === "rejected") degraded.push("IncidentWorkflow");

  // t2: FILTER — retain all (no server-side filtering)
  // t3: SORT by updated_at DESC, limit to maxWorkflows
  const rankedWorkflows = [...(allWorkflows ?? [])]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, maxWorkflows);

  // t4: ENRICH — fetch c3 for top workflow (ENRICHMENT, graceful)
  const enrichedWorkflows: EnrichedWorkflow[] = rankedWorkflows.map((w) => ({ ...w }));
  if (rankedWorkflows.length > 0) {
    const topId = rankedWorkflows[0]!.id;
    try {
      const detail = await fetchWorkflowDetail(ctx, topId);
      if (detail && detail.id === topId) {
        enrichedWorkflows[0] = { ...detail };
      }
    } catch {
      // c3 SKIP on failure — keep rankedWorkflows[0] unchanged
    }
  }

  // Step 2: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = rankedWorkflows.length;
  const shownWorkflows = rankedWorkflows.slice(0, maxResults);

  const workflowRows: Record<string, string>[] = shownWorkflows.map((w) => ({
    "Name": w.name,
    "Description": w.description,
    "Updated At": w.updated_at,
  }));
  const workflowTable = formatCSV(["Name", "Description", "Updated At"], workflowRows);
  const topEnriched = enrichedWorkflows[0];
  const contextLine = `Showing ${total} workflows for incident ${params.incident_id} (service: ${incident.service.name}, urgency: ${incident.urgency})`;
  const content = buildContent(contextLine, buildIncidentContext(incident), workflowTable, buildDetailSection(topEnriched));

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownWorkflows.length, 0,
  );

  // Step 3: Hints
  const hints = buildHints(total, maxWorkflows, incident.urgency, degraded);

  return { content: trimmed, hints, pagination };
};

void WorkflowFinderInput;
