import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { ConnectNetworkProvisioningCheckInput } from "./schema.js";
import type {
  ConnectNetworkProvisioningCheckParams,
  ConnectNetworkItem,
  ConnectNetworkDetail,
  NetworkProject,
  ProjectItem,
  LinkedProject,
  ProjectScopingResult,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchNetworks(
  ctx: ToolContext<VercelClient>,
  params: ConnectNetworkProvisioningCheckParams,
): Promise<{ networks?: ConnectNetworkItem[] }> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ networks?: ConnectNetworkItem[] }>(
    "/v1/connect/networks",
    queryParams,
  );
}

async function fetchNetworkDetail(
  ctx: ToolContext<VercelClient>,
  params: ConnectNetworkProvisioningCheckParams,
  networkId: string,
): Promise<ConnectNetworkDetail> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<ConnectNetworkDetail>(
    `/v1/connect/networks/${networkId}`,
    queryParams,
  );
}

async function fetchNetworkProjects(
  ctx: ToolContext<VercelClient>,
  params: ConnectNetworkProvisioningCheckParams,
  networkId: string,
): Promise<{ projects?: NetworkProject[] }> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ projects?: NetworkProject[] }>(
    `/v1/connect/networks/${networkId}/projects`,
    queryParams,
  );
}

async function fetchAllProjects(
  ctx: ToolContext<VercelClient>,
  params: ConnectNetworkProvisioningCheckParams,
): Promise<{ projects?: ProjectItem[] }> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ projects?: ProjectItem[] }>("/v9/projects", queryParams);
}

// ─── Compute / Derive helpers ────────────────────────────────────

function joinLinkedProjects(
  networkProjects: NetworkProject[],
  allProjects: ProjectItem[],
): LinkedProject[] {
  return networkProjects.map((cp) => {
    const p = allProjects.find((proj) => proj.id === cp.id);
    return {
      id: cp.id,
      name: p?.name ?? cp.name ?? "Unknown",
      framework: p?.framework ?? null,
      live: p?.live ?? null,
    };
  });
}

function computeProjectScoping(
  expectedIds: string[] | undefined,
  linkedProjects: LinkedProject[],
): ProjectScopingResult {
  if (!expectedIds || expectedIds.length === 0) {
    return { verified: null, missing: [], extra: [] };
  }
  const linkedIds = linkedProjects.map((p) => p.id);
  const missing = expectedIds.filter((id) => !linkedIds.includes(id));
  const extra = linkedIds.filter((id) => !expectedIds.includes(id));
  return { verified: missing.length === 0, missing, extra };
}

// ─── Output helpers ──────────────────────────────────────────────

function formatNetworkStatusSection(
  detail: ConnectNetworkDetail,
  isDuplicate: boolean,
  duplicateCount: number,
  linkedProjectCount: number,
): string {
  return [
    "## Network Provisioning Status",
    `Network ID: ${detail.networkId}`,
    `Name: ${detail.name}`,
    `Status: ${detail.status}`,
    `Team ID: ${detail.teamId}`,
    `Created At: ${detail.createdAt}`,
    `Duplicate Count: ${duplicateCount}`,
    `Is Duplicate: ${isDuplicate}`,
    `Linked Projects: ${linkedProjectCount}`,
  ].join("\n");
}

function formatDuplicateTable(candidates: ConnectNetworkItem[]): string {
  if (candidates.length === 0) return "## Duplicate Name Detection\n(none)";
  const headers = ["Network ID", "Name", "Status", "Created At"];
  const rows: Record<string, string>[] = candidates.map((n) => ({
    "Network ID": n.networkId,
    "Name": n.name,
    "Status": n.status,
    "Created At": n.createdAt,
  }));
  return `## Duplicate Name Detection\n${formatCSV(headers, rows)}`;
}

function formatLinkedProjectsTable(
  projects: LinkedProject[],
  maxResults: number,
): { content: string; total: number; shown: number } {
  const total = projects.length;
  const sliced = projects.slice(0, maxResults);
  if (total === 0) {
    return { content: "## Linked Projects\n(none)", total: 0, shown: 0 };
  }
  const headers = ["Project ID", "Name", "Framework", "Live"];
  const rows: Record<string, string>[] = sliced.map((p) => ({
    "Project ID": p.id,
    "Name": p.name,
    "Framework": p.framework ?? "—",
    "Live": p.live === null ? "—" : String(p.live),
  }));
  return {
    content: `## Linked Projects\n${formatCSV(headers, rows)}`,
    total,
    shown: sliced.length,
  };
}

function formatScopingSection(result: ProjectScopingResult): string {
  if (result.verified === null) {
    return "## Project Scoping Verification\n(skipped — expected_project_ids not provided)";
  }
  return [
    "## Project Scoping Verification",
    `Verified: ${result.verified}`,
    `Missing: ${result.missing.length > 0 ? result.missing.join(", ") : "(none)"}`,
    `Extra: ${result.extra.length > 0 ? result.extra.join(", ") : "(none)"}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const connectNetworkProvisioningCheckHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<VercelClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ConnectNetworkProvisioningCheckParams;
  validateRequiredString(params.network_name, "network_name");

  // Step 1: Fetch c1 (CRITICAL)
  let networksResponse: { networks?: ConnectNetworkItem[] };
  try {
    networksResponse = await fetchNetworks(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Connect Network Provisioning Check", featureMsg);
    throw err;
  }
  const allNetworks = networksResponse.networks ?? [];

  // t1: FILTER — duplicate candidates
  const duplicateCandidates = allNetworks.filter(
    (n) => n.name === params.network_name,
  );

  // t2: COMPUTE — resolved network ID
  const resolvedNetworkId =
    params.network_id ?? (duplicateCandidates[0]?.networkId ?? null);
  const duplicateCount = duplicateCandidates.length;
  const isDuplicate = duplicateCount > 1;

  if (!resolvedNetworkId) {
    return featureNotAvailableResult("Connect Network Provisioning Check", `No Connect Network found matching name '${params.network_name}'. Vercel Connect Networks require an Enterprise plan. Contact Vercel sales for access.`);
  }

  // Step 2: Fetch c2 (CRITICAL)
  let networkDetail: ConnectNetworkDetail;
  try {
    networkDetail = await fetchNetworkDetail(ctx, params, resolvedNetworkId);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Connect Network Provisioning Check", featureMsg);
    throw err;
  }

  // Step 3: Fetch c3 + c4 in parallel (ENRICHMENT — degrade gracefully)
  const [r3, r4] = await Promise.allSettled([
    fetchNetworkProjects(ctx, params, networkDetail.networkId),
    fetchAllProjects(ctx, params),
  ]);

  const networkProjectsRaw =
    r3.status === "fulfilled" ? (r3.value.projects ?? []) : [];
  const allProjectsRaw =
    r4.status === "fulfilled" ? (r4.value.projects ?? []) : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("NetworkProjects");
  if (r4.status === "rejected") degraded.push("Projects");

  // t4: JOIN — enrich network projects with full project details
  const linkedProjects = joinLinkedProjects(networkProjectsRaw, allProjectsRaw);

  // t5: COMPUTE — project scoping verification
  const projectScopingResult = computeProjectScoping(
    params.expected_project_ids,
    linkedProjects,
  );

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine =
    `Verifying provisioning of network '${params.network_name}' — ` +
    `${duplicateCount} name collision(s) detected, ${linkedProjects.length} project(s) linked.`;
  const section1 = formatNetworkStatusSection(
    networkDetail,
    isDuplicate,
    duplicateCount,
    linkedProjects.length,
  );
  const section2 = formatDuplicateTable(duplicateCandidates);
  const {
    content: section3,
    total: lpTotal,
    shown: lpShown,
  } = formatLinkedProjectsTable(linkedProjects, maxResults);
  const section4 = formatScopingSection(projectScopingResult);

  const content = [contextLine, section1, section2, section3, section4].join(
    "\n\n",
  );
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    lpTotal,
    lpShown,
    0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Network status 'active' means the network is fully provisioned and operational. Status 'provisioning' means setup is still in progress.",
    "A duplicate count of 1 is expected for a freshly provisioned network. A count > 1 indicates multiple networks share the same name.",
    "If no network_id is provided, the tool resolves it by matching network_name in the list. If multiple matches exist, the first result is used.",
    "Use expected_project_ids to verify that all intended projects were correctly scoped to the new network after provisioning.",
  ];

  if (isDuplicate) {
    hints.push(
      `${duplicateCount} networks share the name '${params.network_name}' — possible duplicate provisioning. Review duplicate candidates and remove the unintended network.`,
    );
  }
  if (networkDetail.status !== "active") {
    hints.push(
      `Network status is '${networkDetail.status}' — provisioning may still be in progress. Wait for status to reach 'active' before attaching projects.`,
    );
  }
  if (linkedProjects.length === 0) {
    hints.push(
      "No projects are linked to this network. Add project scoping via the Vercel dashboard or API before the network becomes operational.",
    );
  }
  if (
    projectScopingResult.verified === false &&
    projectScopingResult.missing.length > 0
  ) {
    hints.push(
      `${projectScopingResult.missing.length} expected project(s) are not linked: ${projectScopingResult.missing.join(", ")}. Attach these projects to complete provisioning.`,
    );
  }
  if (projectScopingResult.extra.length > 0) {
    hints.push(
      `${projectScopingResult.extra.length} unexpected project(s) are linked beyond the expected set: ${projectScopingResult.extra.join(", ")}. Verify whether these should have access to this private network.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void ConnectNetworkProvisioningCheckInput;
