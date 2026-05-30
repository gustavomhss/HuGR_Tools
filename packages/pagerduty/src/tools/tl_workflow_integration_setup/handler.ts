import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { WorkflowIntegrationSetupInput } from "./schema.js";
import type {
  WorkflowIntegrationSetupParams,
  WorkflowIntegration,
  WorkflowIntegrationConnection,
  IncidentWorkflowSummary,
  IncidentWorkflowStep,
  IncidentWorkflowTrigger,
  IncidentWorkflowDetail,
  EnrichedStep,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchWorkflowIntegrations(
  ctx: ToolContext<PagerDutyClient>,
  params: { integration_name: string },
): Promise<{ integrations: WorkflowIntegration[] }> {
  return ctx.provider.get<{ integrations: WorkflowIntegration[] }>(
    "/workflows/integrations",
    { query: params.integration_name },
  );
}

async function fetchIntegrationConnections(
  ctx: ToolContext<PagerDutyClient>,
  integrationId: string,
): Promise<{ connections: WorkflowIntegrationConnection[] }> {
  return ctx.provider.get<{ connections: WorkflowIntegrationConnection[] }>(
    `/workflows/integrations/${integrationId}/connections`,
  );
}

async function fetchIncidentWorkflows(
  ctx: ToolContext<PagerDutyClient>,
  params: { workflow_name: string },
): Promise<{ incident_workflows: IncidentWorkflowSummary[] }> {
  return ctx.provider.get<{ incident_workflows: IncidentWorkflowSummary[] }>(
    "/incident_workflows",
    { name: params.workflow_name },
  );
}

async function fetchWorkflowDetail(
  ctx: ToolContext<PagerDutyClient>,
  workflowId: string,
): Promise<{ incident_workflow: IncidentWorkflowDetail }> {
  return ctx.provider.get<{ incident_workflow: IncidentWorkflowDetail }>(
    `/incident_workflows/${workflowId}`,
  );
}

// ─── Format helper ───────────────────────────────────────────────

function buildOutputContent(
  params: WorkflowIntegrationSetupParams,
  integration: WorkflowIntegration,
  connectionList: WorkflowIntegrationConnection[],
  steps: EnrichedStep[],
  triggers: IncidentWorkflowTrigger[],
  maxResults: number,
): string {
  const contextLine = `Integration: ${params.integration_name} | Connections: ${connectionList.length} found | Workflow: ${params.workflow_name} | Steps: ${steps.length}`;

  const integrationRows: Record<string, string>[] = [{
    "Name": integration.name,
    "Type": integration.type,
    "Vendor": integration.vendor.name,
  }];

  const shownConnections = connectionList.slice(0, maxResults);
  const connectionRows: Record<string, string>[] = shownConnections.map((c) => ({
    "Connection ID": c.id,
    "Name": c.name,
    "Auth Method": c.authentication_type,
    "Status": c.status,
    "Last Authenticated": c.last_authenticated_at,
  }));

  const shownSteps = steps.slice(0, maxResults);
  const stepRows: Record<string, string>[] = shownSteps.map((s) => ({
    "Position": String(s.position),
    "Step Name": s.name,
    "Action ID": s.action_id,
  }));

  const triggerRows: Record<string, string>[] = triggers.map((t) => ({
    "Trigger ID": t.id,
    "Type": t.type,
    "Condition": t.condition,
  }));

  const parts = [
    contextLine,
    "",
    "## Integration Catalog Entry",
    formatCSV(["Name", "Type", "Vendor"], integrationRows),
    "",
    "## Connection Status",
    connectionRows.length > 0
      ? formatCSV(["Connection ID", "Name", "Auth Method", "Status", "Last Authenticated"], connectionRows)
      : "(no connections configured)",
    "",
    "## SEV-1 Workflow Insertion Points",
    stepRows.length > 0
      ? formatCSV(["Position", "Step Name", "Action ID"], stepRows)
      : "(no steps configured)",
    "",
    "## Workflow Triggers",
    triggerRows.length > 0
      ? formatCSV(["Trigger ID", "Type", "Condition"], triggerRows)
      : "(no triggers configured)",
  ];

  return parts.join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const workflowIntegrationSetupHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WorkflowIntegrationSetupParams;
  validateRequiredString(params.integration_name, "integration_name");
  validateRequiredString(params.workflow_name, "workflow_name");

  // Step 1: Phase 1 — fetch c1 and c3 in parallel (independent)
  const [r1, r3] = await Promise.allSettled([
    fetchWorkflowIntegrations(ctx, params),
    fetchIncidentWorkflows(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r3.status === "rejected") throw r3.reason as Error;

  // t1: Filter integrations by exact name
  const integrations = r1.value.integrations ?? [];
  const matchedIntegration = integrations.find(
    (i) => i.name.toLowerCase() === params.integration_name.toLowerCase(),
  );
  if (!matchedIntegration) {
    throw noDataError("WorkflowIntegration", `named '${params.integration_name}'`);
  }

  // t3: Filter workflows by name (exact or substring)
  const allWorkflows = r3.value.incident_workflows ?? [];
  const filteredWorkflows = params.workflow_filter_exact
    ? allWorkflows.filter((w) => w.name.toLowerCase() === params.workflow_name.toLowerCase())
    : allWorkflows.filter((w) => w.name.toLowerCase().includes(params.workflow_name.toLowerCase()));
  if (filteredWorkflows.length === 0) {
    throw noDataError("IncidentWorkflow", `named '${params.workflow_name}'`);
  }
  const matchedWorkflow = filteredWorkflows[0]!;

  // Step 1b: Phase 2 — fetch c2 and c4 in parallel (depend on c1/c3 results)
  const [r2, r4] = await Promise.allSettled([
    fetchIntegrationConnections(ctx, matchedIntegration.id),
    fetchWorkflowDetail(ctx, matchedWorkflow.id),
  ]);

  if (r2.status === "rejected") throw r2.reason as Error;
  if (r4.status === "rejected") throw r4.reason as Error;

  // t2: Extract connections
  const connectionList = r2.value.connections ?? [];
  const connectionCount = connectionList.length;

  // t4: Extract workflow detail with 1-based positions
  const workflowDetail = r4.value.incident_workflow;
  const steps: EnrichedStep[] = (workflowDetail.steps ?? []).map(
    (step: IncidentWorkflowStep, idx: number) => ({ ...step, position: idx + 1 }),
  );
  const stepCount = steps.length;
  const triggers = workflowDetail.triggers ?? [];

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const content = buildOutputContent(params, matchedIntegration, connectionList, steps, triggers, maxResults);
  const total = 1 + connectionCount + stepCount + triggers.length;
  const shown = 1 + Math.min(connectionCount, maxResults) + Math.min(stepCount, maxResults) + triggers.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints: string[] = [
    "WorkflowIntegration connections must be in 'active' authentication status before they can be referenced in IncidentWorkflow steps.",
    "IncidentWorkflow steps reference action_id values from the workflow action catalog at GET /incident_workflows/actions.",
    "A workflow trigger of type 'incident.priority' with condition 'P1' identifies the SEV-1 automated entry point for action insertion.",
  ];
  if (connectionCount === 0) {
    hints.push(`No connections found for '${params.integration_name}'. Create a connection via PagerDuty UI under Automation > Workflow Integrations before referencing this integration in a workflow step.`);
  } else if (connectionList.some((c) => c.status !== "active")) {
    hints.push(`${connectionCount} connection(s) found but one or more are not 'active'. Re-authenticate inactive connections before adding integration steps to the workflow.`);
  }
  if (stepCount === 0) {
    hints.push(`Workflow '${params.workflow_name}' has no steps configured. Add steps via the PagerDuty workflow editor before inserting the integration action.`);
  } else {
    hints.push(`Workflow '${params.workflow_name}' has ${stepCount} existing step(s). Insert the new integration action at the appropriate position to preserve trigger and notification sequencing.`);
  }
  if (triggers.length === 0) {
    hints.push(`Workflow '${params.workflow_name}' has no triggers configured. Add an incident.priority P1 trigger to ensure the workflow fires automatically on SEV-1 incidents.`);
  }

  return { content: trimmed, hints, pagination };
};

void WorkflowIntegrationSetupInput;
