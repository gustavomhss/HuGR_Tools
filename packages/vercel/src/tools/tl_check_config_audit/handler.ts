import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { CheckConfigAuditInput } from "./schema.js";
import type {
  CheckConfigAuditParams,
  ProjectInfo,
  CheckConfig,
  GapMatrixEntry,
  DeploymentItem,
  RecentDeployment,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProject(
  ctx: ToolContext<VercelClient>,
  idOrName: string,
  teamId?: string | null,
): Promise<ProjectInfo> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  return ctx.provider.get<ProjectInfo>(`/v1/projects/${idOrName}`, queryParams);
}

async function fetchProjectChecks(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  teamId?: string | null,
): Promise<CheckConfig[]> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  const response = await ctx.provider.get<unknown>(
    `/v2/projects/${projectId}/checks`,
    queryParams,
  );
  if (Array.isArray(response)) return response as CheckConfig[];
  const wrapped = response as { checks?: CheckConfig[] };
  return wrapped.checks ?? [];
}

async function fetchDeployments(
  ctx: ToolContext<VercelClient>,
  projectId: string,
  teamId?: string | null,
): Promise<RecentDeployment[]> {
  const queryParams: Record<string, string> = { limit: "5" };
  if (teamId) queryParams["teamId"] = teamId;
  const response = await ctx.provider.get<unknown>(
    `/v6/projects/${projectId}/deployments`,
    queryParams,
  );
  const items = Array.isArray(response)
    ? (response as DeploymentItem[])
    : ((response as { deployments?: DeploymentItem[] }).deployments ?? []);
  return [...items]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 5)
    .map((d) => ({
      id: d.id,
      url: d.url,
      state: d.state,
      createdAt: d.createdAt,
      target: d.target ?? null,
      commitRef: d.meta?.githubCommitRef ?? null,
    }));
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeGapMatrix(
  newChecks: CheckConfig[],
  refChecks: CheckConfig[],
): GapMatrixEntry[] {
  return refChecks.map((refCheck) => {
    const matched = newChecks.find(
      (c) => c.name.toLowerCase() === refCheck.name.toLowerCase(),
    );
    return {
      checkName: refCheck.name,
      referenceStatus: refCheck.status,
      referenceConclusion: refCheck.conclusion ?? null,
      newProjectStatus: matched !== undefined ? "PRESENT" : "MISSING",
      newProjectConclusion: matched !== undefined ? (matched.conclusion ?? null) : null,
    };
  });
}

// ─── Format helpers ──────────────────────────────────────────────

function buildProjectSummary(
  newProject: ProjectInfo,
  refProject: ProjectInfo,
  gapCount: number,
  missingCount: number,
): string {
  return [
    "## Project Summary",
    `New Project: ${newProject.name} (${newProject.id}) — framework: ${newProject.framework ?? "unknown"}`,
    `Reference Project: ${refProject.name} (${refProject.id}) — framework: ${refProject.framework ?? "unknown"}`,
    `Gap: ${missingCount} of ${gapCount} reference check(s) missing from new project`,
  ].join("\n");
}

function buildChecksTable(title: string, checks: CheckConfig[]): string {
  if (checks.length === 0) return `## ${title}\n(none)`;
  const headers = ["Check Name", "Status", "Conclusion"];
  const rows: Record<string, string>[] = checks.map((c) => ({
    "Check Name": c.name,
    "Status": c.status,
    "Conclusion": c.conclusion ?? "—",
  }));
  return `## ${title}\n${formatCSV(headers, rows)}`;
}

function buildGapTable(gapMatrix: GapMatrixEntry[]): string {
  if (gapMatrix.length === 0) return "## Check Config Gap Analysis\n(none)";
  const headers = ["Check Name", "Reference Status", "New Project Status"];
  const rows: Record<string, string>[] = gapMatrix.map((e) => ({
    "Check Name": e.checkName,
    "Reference Status": e.referenceStatus,
    "New Project Status": e.newProjectStatus,
  }));
  return `## Check Config Gap Analysis\n${formatCSV(headers, rows)}`;
}

function buildDeploymentsTable(deployments: RecentDeployment[]): string {
  if (deployments.length === 0) return "## Recent Deployments (New Project)\n(none)";
  const headers = ["Deployment ID", "URL", "State", "Target", "Commit Ref"];
  const rows: Record<string, string>[] = deployments.map((d) => ({
    "Deployment ID": d.id,
    "URL": d.url,
    "State": d.state,
    "Target": d.target ?? "—",
    "Commit Ref": d.commitRef ?? "—",
  }));
  return `## Recent Deployments (New Project)\n${formatCSV(headers, rows)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const checkConfigAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as CheckConfigAuditParams;
  validateRequiredString(params.new_project_id, "new_project_id");
  validateRequiredString(params.reference_project_id, "reference_project_id");

  // Step 1: Fetch both projects in parallel (both CRITICAL)
  const [r1, r2] = await Promise.allSettled([
    fetchProject(ctx, params.new_project_id, params.team_id),
    fetchProject(ctx, params.reference_project_id, params.team_id),
  ]);

  if (r1.status === "rejected") throw noDataError("Project", `new project "${params.new_project_id}"`);
  if (r2.status === "rejected") throw noDataError("Project", `reference project "${params.reference_project_id}"`);

  const newProject = r1.value;
  const refProject = r2.value;

  // Step 2: Fetch checks and deployments in parallel
  const [r3, r4, r5] = await Promise.allSettled([
    fetchProjectChecks(ctx, newProject.id, params.team_id),
    fetchProjectChecks(ctx, refProject.id, params.team_id),
    fetchDeployments(ctx, newProject.id, params.team_id),
  ]);

  const newProjectChecks = r3.status === "fulfilled" ? r3.value : [];
  const referenceProjectChecks = r4.status === "fulfilled" ? r4.value : [];
  const recentDeployments = r5.status === "fulfilled" ? r5.value : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("NewProjectChecks");
  if (r4.status === "rejected") degraded.push("ReferenceProjectChecks");
  if (r5.status === "rejected") degraded.push("Deployments");

  // Step 3: Transform
  const gapMatrix = computeGapMatrix(newProjectChecks, referenceProjectChecks);
  const missingCount = gapMatrix.filter((e) => e.newProjectStatus === "MISSING").length;

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Check config audit: ${newProject.name} vs reference ${refProject.name} — ${missingCount} missing check(s) identified`;
  const sections = [
    contextLine,
    buildProjectSummary(newProject, refProject, gapMatrix.length, missingCount),
    buildChecksTable("Reference Project Check Configurations", referenceProjectChecks),
    buildChecksTable("New Project Check Configurations", newProjectChecks),
    buildGapTable(gapMatrix.slice(0, maxResults)),
    buildDeploymentsTable(recentDeployments),
  ];
  const content = sections.join("\n\n");
  const totalItems =
    gapMatrix.length + newProjectChecks.length + referenceProjectChecks.length + recentDeployments.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, totalItems, 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Check configs in Vercel define CI/CD quality gates that must pass before a deployment can be promoted.",
    "An empty check config list means no quality gates are currently registered for that project.",
    "Check status values: 'registered' (created, not yet run), 'running' (in progress), 'completed' (finished). Conclusion values: 'succeeded', 'failed', 'canceled', 'skipped', 'timed_out'.",
  ];
  if (missingCount > 0) {
    hints.push(`${missingCount} check config(s) present in the reference project are missing from the new project and must be configured before production promotion.`);
  }
  if (newProjectChecks.length === 0 && referenceProjectChecks.length > 0) {
    hints.push(`New project has no check configs configured. Reference project has ${referenceProjectChecks.length} check config(s) — all are missing from the new project.`);
  }
  if (recentDeployments.length === 0) {
    hints.push("No deployments found for the new project — the project has not been deployed yet, so check configs have not been exercised.");
  }
  if (referenceProjectChecks.length === 0) {
    hints.push("Reference project has no check configs configured — unable to generate a gap matrix. Verify the correct reference project ID was provided.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void CheckConfigAuditInput;
