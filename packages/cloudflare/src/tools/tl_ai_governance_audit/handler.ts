import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { AiGovernanceAuditInput } from "./schema.js";
import type { AiGovernanceAuditParams } from "./types.js";
import type {
  McpPortalSummary,
  McpPortalDetail,
  AccessApplication,
  AccessPolicy,
  AuditLogEvent,
  PortalEnriched,
  DriftFinding,
  GovernanceReport,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Internal type ───────────────────────────────────────────────

type PortalWithApp = McpPortalDetail & { matched_application: AccessApplication | null };

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchMcpPortals(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<McpPortalSummary[]>> {
  return ctx.provider.get<McpPortalSummary[]>(`/accounts/${accountId}/access/ai-controls/mcp/portals`);
}

async function fetchMcpPortalDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  portalId: string,
): Promise<CloudflareResponse<McpPortalDetail | null>> {
  return ctx.provider.get<McpPortalDetail | null>(
    `/accounts/${accountId}/access/ai-controls/mcp/portals/${portalId}`,
  );
}

async function fetchAccessApps(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccessApplication[]>> {
  return ctx.provider.get<AccessApplication[]>(`/accounts/${accountId}/access/apps`);
}

async function fetchAccessPolicies(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccessPolicy[]>> {
  return ctx.provider.get<AccessPolicy[]>(`/accounts/${accountId}/access/policies`);
}

async function fetchAuditLogs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  since?: string,
): Promise<CloudflareResponse<AuditLogEvent[]>> {
  const queryParams: Record<string, string> = {};
  if (since) queryParams.since = since;
  return ctx.provider.get<AuditLogEvent[]>(`/accounts/${accountId}/audit_logs`, queryParams);
}

// ─── Transform helpers ───────────────────────────────────────────

function mergePortalDetails(
  portals: McpPortalSummary[],
  detailResults: PromiseSettledResult<CloudflareResponse<McpPortalDetail | null>>[],
): McpPortalDetail[] {
  return portals.map((portal, idx) => {
    const r = detailResults[idx];
    const detail = r?.status === "fulfilled" ? r.value.result : null;
    return {
      id: portal.id,
      name: portal.name,
      servers: detail?.servers ?? [],
      access_application_id: detail?.access_application_id ?? null,
      policies: detail?.policies ?? [],
      created_at: portal.created_at,
      updated_at: portal.updated_at,
    };
  });
}

function joinWithApps(
  portals: McpPortalDetail[],
  apps: AccessApplication[],
): PortalWithApp[] {
  return portals.map((p) => ({
    ...p,
    matched_application: apps.find((a) => a.id === p.access_application_id) ?? null,
  }));
}

function enrichWithPolicies(
  portals: PortalWithApp[],
  policies: AccessPolicy[],
): PortalEnriched[] {
  return portals.map((p) => ({
    ...p,
    resolved_policies: policies.filter((pol) => p.policies.includes(pol.id)),
  }));
}

function computeDrift(
  portals: PortalEnriched[],
  approvedServerIds: Array<{ portal_id: string; server_ids: string[] }> | null,
): DriftFinding[] {
  if (!approvedServerIds || approvedServerIds.length === 0) return [];
  const findings: DriftFinding[] = [];
  for (const portal of portals) {
    const entry = approvedServerIds.find((e) => e.portal_id === portal.id);
    if (!entry) continue;
    const added = portal.servers
      .filter((s) => !entry.server_ids.includes(s.id))
      .map((s) => ({ id: s.id, name: s.name }));
    const removed = entry.server_ids.filter((id) => !portal.servers.find((s) => s.id === id));
    if (added.length > 0 || removed.length > 0) {
      findings.push({
        portal_id: portal.id,
        portal_name: portal.name,
        added_servers: added,
        removed_servers: removed,
        severity: added.length > 0 ? "UNAUTHORIZED_ADDITION" : "MISSING_SERVER",
      });
    }
  }
  return findings;
}

function filterAuditEvents(logs: AuditLogEvent[], auditMode: boolean): AuditLogEvent[] {
  if (!auditMode || logs.length === 0) return [];
  return logs
    .filter(
      (l) =>
        l.resource.type === "mcp_portal" ||
        l.resource.type === "mcp_server" ||
        l.action.type.includes("mcp"),
    )
    .sort((a, b) => new Date(b.when).getTime() - new Date(a.when).getTime())
    .slice(0, 100);
}

function buildGovernanceReport(
  portals: PortalEnriched[],
  drift: DriftFinding[],
  audit: AuditLogEvent[],
): GovernanceReport {
  return {
    portal_count: portals.length,
    total_servers: portals.reduce((sum, p) => sum + p.servers.length, 0),
    drift_count: drift.length,
    unauthorized_additions: drift.filter((f) => f.severity === "UNAUTHORIZED_ADDITION"),
    missing_servers: drift.filter((f) => f.severity === "MISSING_SERVER"),
    portals_without_app: portals.filter((p) => p.matched_application === null).length,
    portals_without_policies: portals.filter((p) => p.resolved_policies.length === 0).length,
    portals,
    drift_findings: drift,
    audit_timeline: audit,
  };
}

// ─── Output section builders ─────────────────────────────────────

function buildPortalInventorySection(portals: PortalEnriched[], maxRows: number): string {
  const rows: Record<string, string>[] = portals.slice(0, maxRows).map((p) => ({
    "Portal Name": p.name,
    "ID": p.id,
    "Connected Servers": p.servers.map((s) => s.name).join(", ") || "None",
    "Access Application": p.matched_application?.name ?? "None",
    "Policies": p.resolved_policies.map((pol) => pol.name).join(", ") || "None",
  }));
  return formatCSV(
    ["Portal Name", "ID", "Connected Servers", "Access Application", "Policies"],
    rows,
  );
}

function buildDriftSection(findings: DriftFinding[]): string {
  if (findings.length === 0) return "No configuration drift detected.";
  const rows: Record<string, string>[] = findings.map((f) => ({
    "Portal": f.portal_name,
    "Finding Type": f.severity,
    "Added Servers": f.added_servers.map((s) => s.name).join(", ") || "None",
    "Missing Servers": f.removed_servers.join(", ") || "None",
  }));
  return formatCSV(
    ["Portal", "Finding Type", "Added Servers", "Missing Servers"],
    rows,
  );
}

function buildPolicyAlignmentSection(portals: PortalEnriched[]): string {
  const rows: Record<string, string>[] = [];
  for (const portal of portals) {
    if (portal.resolved_policies.length === 0) {
      rows.push({
        "Portal": portal.name,
        "Linked Application": portal.matched_application?.name ?? "None",
        "Policy Name": "None",
        "Decision": "N/A",
      });
    } else {
      for (const policy of portal.resolved_policies) {
        rows.push({
          "Portal": portal.name,
          "Linked Application": portal.matched_application?.name ?? "None",
          "Policy Name": policy.name,
          "Decision": policy.decision,
        });
      }
    }
  }
  if (rows.length === 0) return "No policy alignment data available.";
  return formatCSV(
    ["Portal", "Linked Application", "Policy Name", "Decision"],
    rows,
  );
}

function buildTimelineSection(events: AuditLogEvent[]): string {
  if (events.length === 0) return "No MCP audit events found in the specified time window.";
  return events
    .map(
      (e) =>
        `- [${e.when}] ${e.actor.email} (${e.actor.type}): ${e.action.type} on ${e.resource.type}/${e.resource.id} — ${e.action.result ? "SUCCESS" : "FAILED"}`,
    )
    .join("\n");
}

function buildSummarySection(report: GovernanceReport): string {
  return [
    `Portal Count: ${report.portal_count}`,
    `Total Connected Servers: ${report.total_servers}`,
    `Drift Findings: ${report.drift_count}`,
    `Unauthorized Additions: ${report.unauthorized_additions.length}`,
    `Missing Servers: ${report.missing_servers.length}`,
    `Portals Without Access App: ${report.portals_without_app}`,
    `Portals Without Policies: ${report.portals_without_policies}`,
    `Audit Events Found: ${report.audit_timeline.length}`,
  ].join("\n");
}

function buildContent(
  report: GovernanceReport,
  portals: PortalEnriched[],
  drift: DriftFinding[],
  audit: AuditLogEvent[],
  maxRows: number,
  auditMode: boolean,
  accountId: string,
): string {
  const ctxLine = `Auditing ${report.portal_count} MCP portals for account ${accountId} | ${report.drift_count} drift findings | ${report.total_servers} total connected servers`;
  const sections = [
    ctxLine,
    `## MCP Portal Inventory\n\n${buildPortalInventorySection(portals, maxRows)}`,
    `## Configuration Drift Analysis\n\n${buildDriftSection(drift)}`,
    `## Access Policy Alignment\n\n${buildPolicyAlignmentSection(portals)}`,
    ...(auditMode
      ? [`## Change Attribution Timeline\n\n${buildTimelineSection(audit)}`]
      : []),
    `## Governance Summary\n\n${buildSummarySection(report)}`,
  ];
  return sections.join("\n\n");
}

function buildHints(
  report: GovernanceReport,
  drift: DriftFinding[],
  audit: AuditLogEvent[],
  degraded: string[],
): string[] {
  const hints: string[] = [
    "MCP portals control which AI agent MCP servers are accessible; each portal maps to an Access application that enforces authentication policies for AI agent connections",
    "Drift detection requires approved_server_ids baseline — without it the tool operates in inventory-only mode and reports current state without comparison against approved configuration",
    "Audit log trace (audit_mode=true) covers the time window from 'since' to now; omitting 'since' may return a large volume of historical log entries",
  ];
  if (drift.length > 0) {
    hints.push(
      `${drift.length} portals have configuration drift; review unauthorized_additions and missing_servers sections for remediation actions`,
    );
  }
  if (report.portals_without_policies > 0) {
    hints.push(
      `${report.portals_without_policies} portals have no access policies configured — verify this is intentional, as these portals may lack authentication enforcement`,
    );
  }
  if (audit.length > 0) {
    hints.push(
      `${audit.length} MCP-related audit events found in the specified time window; review attribution timeline for unauthorized change details`,
    );
  }
  if (report.portals_without_app > 0) {
    hints.push(
      `${report.portals_without_app} portals have no linked Access application — these portals cannot enforce Cloudflare Access authentication policies`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const aiGovernanceAuditHandler = async (
  rawParams: AiGovernanceAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AiGovernanceAuditParams;
  void AiGovernanceAuditInput;

  // Step 1: Fetch portal list (CRITICAL — sequential)
  const portalListResp = await fetchMcpPortals(ctx, params.account_id);
  const allPortals = portalListResp.result ?? [];

  if (allPortals.length === 0) {
    throw noDataError("McpPortal", `account ${params.account_id}`);
  }

  const filteredPortals =
    params.portal_ids?.length
      ? allPortals.filter((p) => (params.portal_ids ?? []).includes(p.id))
      : allPortals;

  if (filteredPortals.length === 0) {
    throw noDataError("McpPortal", `filtered portals in account ${params.account_id}`);
  }

  // Step 2: Parallel enrichment calls (c3, c4, c5)
  const auditPromise = params.audit_mode
    ? fetchAuditLogs(ctx, params.account_id, params.since ?? undefined)
    : Promise.resolve({ success: true, errors: [], messages: [], result: [] as AuditLogEvent[] });

  const [appsResult, policiesResult, auditResult] = await Promise.allSettled([
    fetchAccessApps(ctx, params.account_id),
    fetchAccessPolicies(ctx, params.account_id),
    auditPromise,
  ]);

  // Step 3: Parallel portal detail calls (c2 — one per portal)
  const detailResults = await Promise.allSettled(
    filteredPortals.map((p) => fetchMcpPortalDetail(ctx, params.account_id, p.id)),
  );

  const accessApps =
    appsResult.status === "fulfilled" ? (appsResult.value.result ?? []) : [];
  const accessPolicies =
    policiesResult.status === "fulfilled" ? (policiesResult.value.result ?? []) : [];
  const auditLogs =
    auditResult.status === "fulfilled" ? (auditResult.value.result ?? []) : [];

  const degraded: string[] = [];
  if (appsResult.status === "rejected") degraded.push("AccessApplication");
  if (policiesResult.status === "rejected") degraded.push("AccessPolicy");

  // Steps t1–t6: Transform pipeline
  const portalsWithDetails = mergePortalDetails(filteredPortals, detailResults);
  const portalsWithApps = joinWithApps(portalsWithDetails, accessApps);
  const portalsEnriched = enrichWithPolicies(portalsWithApps, accessPolicies);
  const driftFindings = computeDrift(portalsEnriched, (params.approved_server_ids ?? null) as Array<{ portal_id: string; server_ids: string[] }> | null);
  const mcpAuditEvents = filterAuditEvents(auditLogs, params.audit_mode ?? false);
  const report = buildGovernanceReport(portalsEnriched, driftFindings, mcpAuditEvents);

  // Step 4: Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxRows = getMaxResults("concise");
  const total = portalsEnriched.length;
  const shown = Math.min(total, maxRows);

  const content = buildContent(
    report,
    portalsEnriched,
    driftFindings,
    mcpAuditEvents,
    maxRows,
    params.audit_mode ?? false,
    params.account_id,
  );

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(report, driftFindings, mcpAuditEvents, degraded);

  return { content: trimmed, hints, pagination };
};
