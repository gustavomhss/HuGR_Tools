import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { ConnectNetworkAuditInput } from "./schema.js";
import type {
  ConnectNetworkAuditParams,
  NetworkListItem,
  NetworkDetail,
  NetworkProject,
  EnrichedNetwork,
  ClassifiedNetwork,
  ComplianceSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchNetworks(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string },
): Promise<{ networks: NetworkListItem[] }> {
  return ctx.provider.get<{ networks: NetworkListItem[] }>("/v1/connect/networks", {
    teamId: params.team_id,
  });
}

async function fetchNetworkDetail(
  ctx: ToolContext<VercelClient>,
  networkId: string,
  teamId: string,
): Promise<NetworkDetail> {
  return ctx.provider.get<NetworkDetail>(`/v1/connect/networks/${networkId}`, {
    teamId,
  });
}

async function fetchNetworkProjects(
  ctx: ToolContext<VercelClient>,
  networkId: string,
  teamId: string,
): Promise<NetworkProject[]> {
  const res = await ctx.provider.get<{ projects?: NetworkProject[]; data?: NetworkProject[] }>(
    `/v1/connect/networks/${networkId}/projects`,
    { teamId },
  );
  return res.projects ?? res.data ?? [];
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeAgeInDays(createdAt: string): number {
  return Math.floor((Date.now() - new Date(createdAt).getTime()) / 86400000);
}

function deriveCategory(
  network: EnrichedNetwork,
  ageInDays: number,
  staleThreshold: number,
): ClassifiedNetwork["compliance_category"] {
  if (!network.name || network.name.trim() === "") return "UNDOCUMENTED";
  if (network.projects.length === 0 && ageInDays >= staleThreshold) return "ORPHANED";
  if (network.projects.length === 0 && ageInDays < staleThreshold) return "STALE";
  return "COMPLIANT";
}

function buildSummary(networks: ClassifiedNetwork[]): ComplianceSummary {
  return {
    total: networks.length,
    compliant: networks.filter((n) => n.compliance_category === "COMPLIANT").length,
    undocumented: networks.filter((n) => n.compliance_category === "UNDOCUMENTED").length,
    orphaned: networks.filter((n) => n.compliance_category === "ORPHANED").length,
    stale: networks.filter((n) => n.compliance_category === "STALE").length,
  };
}

function sortByAgeDesc(networks: ClassifiedNetwork[]): ClassifiedNetwork[] {
  return [...networks].sort((a, b) => b.ageInDays - a.ageInDays);
}

function buildOrphanedTable(networks: ClassifiedNetwork[]): string {
  if (networks.length === 0) return "";
  const headers = ["Network ID", "Name", "Status", "Age (days)", "Region", "Created At"];
  const rows: Record<string, string>[] = networks.map((n) => ({
    "Network ID": n.networkId,
    "Name": n.name || "(no name)",
    "Status": n.status,
    "Age (days)": String(n.ageInDays),
    "Region": n.region ?? "",
    "Created At": n.createdAt,
  }));
  return `## Orphaned Networks\n${formatCSV(headers, rows)}`;
}

function buildUndocumentedTable(networks: ClassifiedNetwork[]): string {
  if (networks.length === 0) return "";
  const headers = ["Network ID", "Name", "Status", "Age (days)", "Project Count"];
  const rows: Record<string, string>[] = networks.map((n) => ({
    "Network ID": n.networkId,
    "Name": n.name || "(no name)",
    "Status": n.status,
    "Age (days)": String(n.ageInDays),
    "Project Count": String(n.projectCount),
  }));
  return `## Undocumented Networks\n${formatCSV(headers, rows)}`;
}

function buildStaleTable(networks: ClassifiedNetwork[]): string {
  if (networks.length === 0) return "";
  const headers = ["Network ID", "Name", "Status", "Age (days)", "Project Count"];
  const rows: Record<string, string>[] = networks.map((n) => ({
    "Network ID": n.networkId,
    "Name": n.name || "(no name)",
    "Status": n.status,
    "Age (days)": String(n.ageInDays),
    "Project Count": String(n.projectCount),
  }));
  return `## Stale Networks\n${formatCSV(headers, rows)}`;
}

function buildCompliantTable(networks: ClassifiedNetwork[]): string {
  if (networks.length === 0) return "";
  const headers = ["Network ID", "Name", "Status", "Project Count", "Region"];
  const rows: Record<string, string>[] = networks.map((n) => ({
    "Network ID": n.networkId,
    "Name": n.name,
    "Status": n.status,
    "Project Count": String(n.projectCount),
    "Region": n.region ?? "",
  }));
  return `## Compliant Networks\n${formatCSV(headers, rows)}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const connectNetworkAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as ConnectNetworkAuditParams;
  validateRequiredString(params.team_id, "team_id");
  const staleThreshold = params.stale_threshold_days ?? 90;

  // ── Step 1: Fetch network list (c1 — CRITICAL) ──────────────
  const listResponse = await fetchNetworks(ctx, params);
  const networkList: NetworkListItem[] = listResponse.networks ?? [];

  // ── Step 2: Fan-out c2 + c3 per network ────────────────────
  const enrichedNetworks: EnrichedNetwork[] = [];

  if (networkList.length > 0) {
    const detailResults = await Promise.allSettled(
      networkList.map((n) => fetchNetworkDetail(ctx, n.networkId, params.team_id)),
    );
    const projectResults = await Promise.allSettled(
      networkList.map((n) => fetchNetworkProjects(ctx, n.networkId, params.team_id)),
    );

    for (let i = 0; i < networkList.length; i++) {
      const base = networkList[i]!;
      const detailResult = detailResults[i]!;
      const projectResult = projectResults[i]!;

      const detail: NetworkDetail =
        detailResult.status === "fulfilled"
          ? detailResult.value
          : { ...base, description: null, cidr: null, region: null };

      const projects: NetworkProject[] =
        projectResult.status === "fulfilled" ? projectResult.value : [];

      enrichedNetworks.push({
        networkId: base.networkId,
        name: detail.name ?? base.name,
        status: detail.status ?? base.status,
        teamId: base.teamId,
        createdAt: base.createdAt,
        description: detail.description ?? null,
        cidr: detail.cidr ?? null,
        region: detail.region ?? null,
        projects,
      });
    }
  }

  // ── Step 3: Classify (t2) ───────────────────────────────────
  const classifiedNetworks: ClassifiedNetwork[] = enrichedNetworks.map((n) => {
    const ageInDays = computeAgeInDays(n.createdAt);
    const projectCount = n.projects.length;
    const compliance_category = deriveCategory(n, ageInDays, staleThreshold);
    return { ...n, ageInDays, projectCount, compliance_category };
  });

  // ── Step 4: Aggregate (t3) + Group (t4) ────────────────────
  const summary = buildSummary(classifiedNetworks);
  const compliantList = sortByAgeDesc(classifiedNetworks.filter((n) => n.compliance_category === "COMPLIANT"));
  const undocumentedList = sortByAgeDesc(classifiedNetworks.filter((n) => n.compliance_category === "UNDOCUMENTED"));
  const orphanedList = sortByAgeDesc(classifiedNetworks.filter((n) => n.compliance_category === "ORPHANED"));
  const staleList = sortByAgeDesc(classifiedNetworks.filter((n) => n.compliance_category === "STALE"));

  // ── Step 5: Format output ───────────────────────────────────
  const contextLine = `Audited ${summary.total} Connect networks for team ${params.team_id}: ${summary.compliant} compliant, ${summary.undocumented} undocumented, ${summary.orphaned} orphaned, ${summary.stale} stale`;

  const summaryBlock = [
    "## Compliance Summary",
    `Total: ${summary.total}`,
    `Compliant: ${summary.compliant}`,
    `Undocumented: ${summary.undocumented}`,
    `Orphaned: ${summary.orphaned}`,
    `Stale: ${summary.stale}`,
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const orphanedSlice = orphanedList.slice(0, maxResults);
  const undocumentedSlice = undocumentedList.slice(0, maxResults);
  const staleSlice = staleList.slice(0, maxResults);
  const compliantSlice = compliantList.slice(0, maxResults);

  const sections = [
    contextLine,
    "",
    summaryBlock,
    buildOrphanedTable(orphanedSlice),
    buildUndocumentedTable(undocumentedSlice),
    buildStaleTable(staleSlice),
    buildCompliantTable(compliantSlice),
  ]
    .filter(Boolean)
    .join("\n\n");

  const totalShown = orphanedSlice.length + undocumentedSlice.length + staleSlice.length + compliantSlice.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    sections,
    budget,
    summary.total,
    totalShown,
    0,
  );

  // ── Step 6: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Network status values: 'active' = operational and routing traffic, 'inactive' = not routing traffic, 'pending' = provisioning in progress",
    "Orphaned classification: network has no linked projects AND age >= stale_threshold_days — primary candidate for deletion",
    "Undocumented classification: network has no name — ownership and purpose cannot be determined; add a descriptive name before further action",
    "Compliance categories in order of severity: ORPHANED > UNDOCUMENTED > STALE > COMPLIANT",
  ];

  if (summary.orphaned > 0) {
    hints.push(
      `${summary.orphaned} orphaned network(s) detected — no linked projects and older than ${staleThreshold} days; these are safe deletion candidates pending confirmation`,
    );
  }
  if (summary.undocumented > 0) {
    hints.push(
      `${summary.undocumented} network(s) have no name — ownership and purpose are unknown; attribution is required before security review can be completed`,
    );
  }
  if (summary.stale > 0) {
    hints.push(
      `${summary.stale} network(s) have no linked projects but are under ${staleThreshold} days old — monitor for project linkage or reclassify as orphaned after threshold`,
    );
  }
  if (summary.compliant === summary.total && summary.total > 0) {
    hints.push(`All ${summary.total} networks are compliant — no remediation actions required`);
  }

  return { content: trimmed, hints, pagination };
};

void ConnectNetworkAuditInput;
