import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { EdgeConfigInvestigationInput } from "./schema.js";
import type {
  EdgeConfigInvestigationParams,
  EdgeConfigItem,
  EdgeConfigDetail,
  ProjectRaw,
  ProjectItem,
  ModeInsight,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchEdgeConfigs(
  ctx: ToolContext<VercelClient>,
  params: EdgeConfigInvestigationParams,
): Promise<EdgeConfigItem[]> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  const response = await ctx.provider.get<EdgeConfigItem[] | { items?: EdgeConfigItem[] }>("/v1/edge-config", queryParams);
  // API returns flat array [], not {items: [...]}
  if (Array.isArray(response)) return response;
  return (response as { items?: EdgeConfigItem[] }).items ?? [];
}

async function fetchEdgeConfigDetail(
  ctx: ToolContext<VercelClient>,
  edgeConfigId: string,
  params: EdgeConfigInvestigationParams,
): Promise<EdgeConfigItem> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<EdgeConfigItem>(`/v1/edge-config/${edgeConfigId}`, queryParams);
}

async function fetchProjects(
  ctx: ToolContext<VercelClient>,
  params: EdgeConfigInvestigationParams,
): Promise<{ projects: ProjectRaw[] }> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ projects: ProjectRaw[] }>("/v9/projects", queryParams);
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeEdgeConfigDetail(raw: EdgeConfigItem): EdgeConfigDetail {
  const lastUpdatedIso = new Date(raw.updatedAt).toISOString();
  const ageMs = Date.now() - raw.updatedAt;
  return { ...raw, lastUpdatedIso, ageMs };
}

function extractProjects(projectsRaw: ProjectRaw[]): ProjectItem[] {
  return projectsRaw
    .map((p) => ({
      id: p.id,
      name: p.name,
      framework: p.framework ?? "unknown",
      status: p.live === true ? "live" : "inactive",
      createdAt: p.createdAt,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function computeModeInsight(detail: EdgeConfigDetail, mode: string): ModeInsight {
  if (mode === "propagation") {
    return {
      mode: "propagation",
      digest: detail.digest,
      itemCount: detail.itemCount,
      summary: `Propagation fingerprint — digest: ${detail.digest}, itemCount: ${detail.itemCount}; compare digest across environments to detect config drift`,
    };
  }
  if (mode === "token_rotation") {
    return {
      mode: "token_rotation",
      warning: "Token listing requires a separate GET /v1/edge-config/{edgeConfigId}/tokens call not included in this tool invocation",
      recommendation: `To audit tokens call GET /v1/edge-config/${detail.id}/tokens — review token labels and revoke any unrecognized entries`,
    };
  }
  const verdict =
    detail.ageMs > 3600000
      ? "STALE — last update >1h ago, consider rollback"
      : "FRESH — updated within last hour, no rollback needed";
  return { mode: "rollback", lastUpdatedIso: detail.lastUpdatedIso, ageMs: detail.ageMs, verdict };
}

function formatOverviewSection(detail: EdgeConfigDetail): string {
  return [
    "## Edge Config Overview",
    `ID: ${detail.id}`,
    `Slug: ${detail.slug}`,
    `Team: ${detail.teamId}`,
    `Items: ${detail.itemCount}`,
    `Digest: ${detail.digest}`,
    `Created: ${new Date(detail.createdAt).toISOString()}`,
    `Last Updated: ${detail.lastUpdatedIso}`,
  ].join("\n");
}

function formatFindingsSection(insight: ModeInsight): string {
  const lines = ["## Investigation Findings"];
  if (insight.mode === "rollback") {
    lines.push(`- Mode: rollback`);
    lines.push(`- Last Updated: ${insight.lastUpdatedIso}`);
    lines.push(`- Age: ${Math.round(insight.ageMs / 60000)} minutes`);
    lines.push(`- Verdict: ${insight.verdict}`);
  } else if (insight.mode === "propagation") {
    lines.push(`- Mode: propagation`);
    lines.push(`- ${insight.summary}`);
  } else {
    lines.push(`- Mode: token_rotation`);
    lines.push(`- Warning: ${insight.warning}`);
    lines.push(`- Recommendation: ${insight.recommendation}`);
  }
  return lines.join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const edgeConfigInvestigationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as EdgeConfigInvestigationParams;
  validateRequiredString(params.edge_config_id, "edge_config_id");
  const mode = params.mode ?? "rollback";

  // Step 1: Fetch c1 and c3 in parallel (c2 depends on c1, deferred)
  const [r1, r3] = await Promise.allSettled([
    fetchEdgeConfigs(ctx, params),
    fetchProjects(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  const edgeConfigItems = r1.value;
  const projectsRaw = r3.status === "fulfilled" ? r3.value.projects : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Project");

  // t1: Filter to find matching edge config by id or slug
  const resolvedConfig = edgeConfigItems.find(
    (item) => item.id === params.edge_config_id || item.slug === params.edge_config_id,
  );
  if (!resolvedConfig) {
    throw noDataError("EdgeConfig", `edge config '${params.edge_config_id}'`);
  }

  // Step 2: Fetch c2 (depends on c1 result), then transform
  const edgeConfigRaw = await fetchEdgeConfigDetail(ctx, resolvedConfig.id, params);
  const detail = computeEdgeConfigDetail(edgeConfigRaw); // t2
  const projectList = extractProjects(projectsRaw);      // t3
  const insight = computeModeInsight(detail, mode);       // t4

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = projectList.length;
  const shownProjects = projectList.slice(0, maxResults);

  const projectHeaders = ["Project", "Framework", "Status"];
  const projectRows: Record<string, string>[] = shownProjects.map((p) => ({
    "Project": p.name,
    "Framework": p.framework,
    "Status": p.status,
  }));
  const projectsContent =
    total > 0 ? formatCSV(projectHeaders, projectRows) : "(no team projects found)";
  const contextLine = `Showing Edge Config ${detail.id} investigation — mode: ${mode} — ${detail.itemCount} items, digest: ${detail.digest}`;
  const content = [
    contextLine,
    formatOverviewSection(detail),
    formatFindingsSection(insight),
    `## Connected Projects (Candidate)\n${projectsContent}`,
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownProjects.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Edge Config propagation to edge nodes is globally distributed and typically completes within ~100ms after a write.",
    "itemCount reflects the current number of key-value items in the store; digest changes whenever any item is updated — use digest to detect config drift between environments.",
    "Edge Config connections to projects are established via environment variables; all team projects are listed as candidates because the API does not expose a direct project-to-EdgeConfig mapping.",
  ];
  if (detail.itemCount === 0) {
    hints.push("Edge Config has 0 items — it may have been cleared or was never populated. Verify intent before initiating a rollback.");
  }
  if (detail.ageMs > 86400000) {
    hints.push("Edge Config was last updated more than 24 hours ago — if actively used, this may indicate stale or unintended configuration state.");
  }
  if (mode === "token_rotation") {
    hints.push(`Token rotation mode: token details are not fetched by this tool. To list tokens, call GET /v1/edge-config/${detail.id}/tokens separately and revoke any unrecognized entries.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void EdgeConfigInvestigationInput;
