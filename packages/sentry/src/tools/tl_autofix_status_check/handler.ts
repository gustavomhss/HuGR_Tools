import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { AutofixStatusCheckInput } from "./schema.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";
import type {
  AutofixStatusCheckParams,
  IssueResponse,
  AutofixResponse,
  AutofixStep,
  AutofixFix,
  FinalOutput,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchIssue(
  ctx: ToolContext<SentryClient>,
  params: AutofixStatusCheckParams,
): Promise<IssueResponse> {
  return ctx.provider.get<IssueResponse>(
    `/organizations/${params.organization_slug}/issues/${params.issue_id}/`,
    {},
  );
}

async function fetchAutofix(
  ctx: ToolContext<SentryClient>,
  params: AutofixStatusCheckParams,
): Promise<AutofixResponse> {
  return ctx.provider.get<AutofixResponse>(
    `/organizations/${params.organization_slug}/issues/${params.issue_id}/autofix/`,
    {},
  );
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeAutofixPhase(status: string | null, fix: AutofixFix | null): string {
  if (!status) return "NOT_STARTED";
  if (status === "PROCESSING") return "PROCESSING";
  if (status === "COMPLETED") return fix ? "COMPLETED_WITH_FIX" : "COMPLETED_NO_FIX";
  if (status === "FAILED") return "FAILED";
  return status;
}

function buildFinalOutput(issue: IssueResponse, autofixResp: AutofixResponse): FinalOutput {
  const rawAutofix = autofixResp?.autofix ?? null;
  const steps: AutofixStep[] = rawAutofix?.steps ?? [];
  const fix: AutofixFix | null = rawAutofix?.fix ?? null;
  const autofixPhase = computeAutofixPhase(rawAutofix?.status ?? null, fix);
  return {
    issueId: issue.id,
    issueTitle: issue.title,
    issueStatus: issue.status,
    issuePriority: issue.priority,
    issueCount: issue.count,
    projectName: issue.project.name,
    assignedTo: (issue.assignedTo as { name?: string } | null)?.name ?? null,
    autofixPhase,
    runId: rawAutofix?.runId ?? null,
    stepsCompleted: steps.filter(s => s.status === "COMPLETED").length,
    totalSteps: steps.length,
    steps,
    fixFilesChanged: fix?.diffs?.length ?? 0,
    fixDescription: fix?.description ?? null,
    diffs: fix?.diffs ?? [],
    errorMessage: rawAutofix?.errorMessage ?? null,
    autofixCreatedAt: rawAutofix?.createdAt ?? null,
    autofixUpdatedAt: rawAutofix?.updatedAt ?? null,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatIssueContext(f: FinalOutput): string {
  return [
    `Issue ID: ${f.issueId}`,
    `Title: ${f.issueTitle}`,
    `Status: ${f.issueStatus}`,
    `Priority: ${f.issuePriority}`,
    `Occurrences: ${f.issueCount}`,
    `Project: ${f.projectName}`,
    `Assigned To: ${f.assignedTo ?? "Unassigned"}`,
  ].join("\n");
}

function formatAutofixStatus(f: FinalOutput): string {
  return [
    `Phase: ${f.autofixPhase}`,
    `Run ID: ${f.runId ?? "N/A"}`,
    `Steps Completed: ${f.stepsCompleted}/${f.totalSteps}`,
    `Files Changed: ${f.fixFilesChanged}`,
    `Error: ${f.errorMessage ?? "None"}`,
    `Started: ${f.autofixCreatedAt ?? "N/A"}`,
    `Updated: ${f.autofixUpdatedAt ?? "N/A"}`,
  ].join("\n");
}

function formatStepsTable(steps: AutofixStep[], maxResults: number): string {
  if (steps.length === 0) return "(No steps recorded)";
  const headers = ["Step", "Status", "Message"];
  const rows: Record<string, string>[] = steps.slice(0, maxResults).map(step => ({
    "Step": step.title,
    "Status": step.status,
    "Message": step.completedMessage ?? "",
  }));
  return formatCSV(headers, rows);
}

function formatFixFiles(diffs: Array<{ filePath: string; patch: string }>): string {
  if (diffs.length === 0) return "(No fix files)";
  return diffs.map(d => `- ${d.filePath}`).join("\n");
}

function buildHints(f: FinalOutput): string[] {
  const hints: string[] = [
    "Autofix is powered by Sentry Seer (AI) and runs asynchronously. Analysis may take several minutes to complete.",
    "Autofix status values: NOT_STARTED (no run triggered), PROCESSING (analysis in progress), COMPLETED_WITH_FIX (fix ready), COMPLETED_NO_FIX (analysis done, no fix generated), FAILED (run errored).",
    "A COMPLETED_WITH_FIX status means a code-level patch with file diffs is available for review.",
  ];
  if (f.autofixPhase === "PROCESSING") {
    hints.push(`Autofix is still running (${f.stepsCompleted}/${f.totalSteps} steps completed). Re-run this tool in 30-60 seconds to check for completion.`);
  } else if (f.autofixPhase === "FAILED") {
    hints.push(`Autofix run failed. Error details: ${f.errorMessage ?? "Unknown error"}`);
  } else if (f.autofixPhase === "COMPLETED_WITH_FIX") {
    hints.push(`A fix has been proposed touching ${f.fixFilesChanged} file(s). Review the diffs in the Proposed Fix Files section before applying.`);
  } else if (f.autofixPhase === "NOT_STARTED") {
    hints.push(`No Autofix run has been triggered for this issue. Use the Autofix trigger endpoint (POST /api/0/organizations/{org}/issues/{id}/autofix/) to start one.`);
  } else if (f.autofixPhase === "COMPLETED_NO_FIX") {
    hints.push("Autofix completed root cause analysis but could not generate a code fix. Review the Analysis Steps section for details on the identified root cause.");
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const autofixStatusCheckHandler = async (
  rawParams: AutofixStatusCheckParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "issue_id");
  const params = rawParams as unknown as AutofixStatusCheckParams;

  // Step 1: Fetch (sequential — c2 depends_on c1)
  const issueResponse = await fetchIssue(ctx, params);
  if (!issueResponse?.id) {
    throw noDataError("Issue", `organization ${params.organization_slug}`);
  }
  const autofixResponse = await fetchAutofix(ctx, params);

  // Step 2: Transform (t1 → t2 → t3 → t4)
  const output = buildFinalOutput(issueResponse, autofixResponse);

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const contextLine = `Autofix status for issue #${output.issueId} (${output.issueTitle}): ${output.autofixPhase}`;

  const content = [
    contextLine,
    "",
    "## Issue Context",
    formatIssueContext(output),
    "",
    "## Autofix Status",
    formatAutofixStatus(output),
    "",
    "## Analysis Steps",
    formatStepsTable(output.steps, maxResults),
    "",
    "## Proposed Fix Files",
    formatFixFiles(output.diffs),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // Step 4: Hints
  const hints = buildHints(output);

  return { content: trimmed, hints, pagination };
};

void AutofixStatusCheckInput;
