import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { FleetVersionComplianceInput } from "./schema.js";
import type {
  FleetVersionComplianceParams,
  DevicesResponse,
  PoliciesResponse,
  PostureResponse,
  FleetStatusResponse,
  VersionGroup,
  ComplianceSummary,
  PolicySummaryItem,
  FleetHealth,
  PostureRule,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";

void FleetVersionComplianceInput; // registered by framework

// ─── Internal types ──────────────────────────────────────────────

interface EnforcementContext {
  gap: string;
  rollback: string;
  deadline: string | null;
  splitTunnelRisks: PolicySummaryItem[];
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDevices(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<DevicesResponse> {
  return (await ctx.provider.get<DevicesResponse["result"]>(
    `/accounts/${accountId}/devices`,
  )) as unknown as DevicesResponse;
}

async function fetchPolicies(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<PoliciesResponse> {
  return (await ctx.provider.get<PoliciesResponse["result"]>(
    `/accounts/${accountId}/devices/policies`,
  )) as unknown as PoliciesResponse;
}

async function fetchPostureRules(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<PostureResponse> {
  return (await ctx.provider.get<PostureResponse["result"]>(
    `/accounts/${accountId}/devices/posture`,
  )) as unknown as PostureResponse;
}

async function fetchFleetStatus(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<FleetStatusResponse> {
  return (await ctx.provider.get<FleetStatusResponse["result"]>(
    `/accounts/${accountId}/dex/fleet-status/live`,
  )) as unknown as FleetStatusResponse;
}

// ─── Version helpers ─────────────────────────────────────────────

function parseVersion(version: string): [number, number, number] {
  const parts = (version ?? "0.0.0").split(".");
  return [
    parseInt(parts[0] ?? "0", 10),
    parseInt(parts[1] ?? "0", 10),
    parseInt(parts[2] ?? "0", 10),
  ];
}

function compareVersionTuples(
  a: [number, number, number],
  b: [number, number, number],
): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

// ─── Transformation helpers ──────────────────────────────────────

function computeVersionCompliance(
  devices: DevicesResponse["result"],
  minVersion: string,
): { compliance_summary: ComplianceSummary; version_groups: VersionGroup[] } {
  const minTuple = parseVersion(minVersion);
  const versionMap = new Map<string, { count: number; is_compliant: boolean }>();

  for (const device of devices) {
    const tuple = parseVersion(device.version ?? "0.0.0");
    const is_compliant = compareVersionTuples(tuple, minTuple) >= 0;
    const key = device.version ?? "0.0.0";
    const existing = versionMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      versionMap.set(key, { count: 1, is_compliant });
    }
  }

  const version_groups: VersionGroup[] = Array.from(versionMap.entries())
    .map(([version, { count, is_compliant }]) => ({ version, count, is_compliant }))
    .sort((a, b) => compareVersionTuples(parseVersion(b.version), parseVersion(a.version)));

  const total = devices.length;
  const compliant = version_groups
    .filter(vg => vg.is_compliant)
    .reduce((sum, vg) => sum + vg.count, 0);
  const non_compliant = total - compliant;
  const compliant_pct = total > 0 ? Math.round((compliant / total) * 100) : 0;

  return {
    compliance_summary: { total, compliant, non_compliant, compliant_pct, unique_versions: versionMap.size },
    version_groups,
  };
}

function extractPolicySummary(policies: PoliciesResponse["result"]): PolicySummaryItem[] {
  return policies
    .map(p => {
      const excludeCount = (p.exclude ?? []).length;
      const includeCount = (p.include ?? []).length;
      const split_tunnel_mode =
        excludeCount > 0 && includeCount === 0 ? "exclude" :
        includeCount > 0 && excludeCount === 0 ? "include" :
        excludeCount > 0 && includeCount > 0 ? "both" : "none";
      return {
        policy_id: p.policy_id,
        name: p.name,
        precedence: p.precedence,
        enabled: p.enabled,
        split_tunnel_mode,
        split_tunnel_entry_count: excludeCount + includeCount,
      };
    })
    .sort((a, b) => a.precedence - b.precedence);
}

function filterVersionPostureRules(rules: PostureResponse["result"]): PostureRule[] {
  return rules.filter(r =>
    r.type === "os_version" ||
    (r.input !== null && r.input !== undefined && r.input.version !== undefined),
  );
}

function extractFleetHealth(response: FleetStatusResponse | null): FleetHealth | null {
  if (!response || !response.result) return null;
  const r = response.result;
  return { devices_total: r.devices_total, connectivity_pct: r.connectivity_percentage, breakdown: r.breakdown };
}

function computeRollbackCriteria(summary: ComplianceSummary): string {
  if (summary.total > 0 && summary.non_compliant / summary.total > 0.5) {
    return "HIGH_RISK: over 50% of fleet is non-compliant — phased rollout recommended before enforcing minimum version";
  }
  return "LOW_RISK: majority of fleet is already compliant — enforcement is safe to proceed";
}

// ─── Output builders ─────────────────────────────────────────────

function buildVersionDistributionCSV(
  versionGroups: VersionGroup[],
  total: number,
  maxRows: number,
): string {
  if (versionGroups.length === 0) return "No Device data found in fleet.";
  const shown = versionGroups.slice(0, maxRows);
  const rows: Record<string, string>[] = shown.map(vg => ({
    "Version": vg.version,
    "Device Count": String(vg.count),
    "Compliance Status": vg.is_compliant ? "Compliant" : "Non-Compliant",
    "% of Fleet": `${total > 0 ? Math.round((vg.count / total) * 100) : 0}%`,
  }));
  return formatCSV(
    ["Version", "Device Count", "Compliance Status", "% of Fleet"],
    rows,
  );
}

function buildPoliciesCSV(policies: PolicySummaryItem[]): string {
  if (policies.length === 0) return "No device policies configured.";
  const rows: Record<string, string>[] = policies.map(p => ({
    "Policy Name": p.name,
    "Precedence": String(p.precedence),
    "Enabled": p.enabled ? "Yes" : "No",
    "Split Tunnel Mode": p.split_tunnel_mode,
    "Tunnel Entry Count": String(p.split_tunnel_entry_count),
  }));
  return formatCSV(
    ["Policy Name", "Precedence", "Enabled", "Split Tunnel Mode", "Tunnel Entry Count"],
    rows,
  );
}

function buildPostureRulesCSV(rules: PostureRule[]): string {
  if (rules.length === 0) return "No version posture rules configured.";
  const rows: Record<string, string>[] = rules.map(r => ({
    "Rule Name": r.name,
    "Type": r.type,
    "Schedule": r.schedule ?? "",
    "Expiration": r.expiration ?? "",
    "Platform Match": (r.match ?? []).map(m => m.platform).join(", "),
  }));
  return formatCSV(
    ["Rule Name", "Type", "Schedule", "Expiration", "Platform Match"],
    rows,
  );
}

function buildOutputContent(
  params: FleetVersionComplianceParams,
  summary: ComplianceSummary,
  versionGroups: VersionGroup[],
  policies: PolicySummaryItem[],
  postureRules: PostureRule[],
  fleetHealth: FleetHealth | null,
  enforcement: EnforcementContext,
  env: Record<string, unknown> | undefined,
): ReturnType<typeof enforceTokenBudget> {
  const maxVersionRows = getMaxResults("concise");
  const shown = Math.min(versionGroups.length, maxVersionRows);

  const contextLine = `Fleet compliance assessment for account ${params.account_id}: ${summary.total} devices scanned, ${summary.compliant} compliant (${summary.compliant_pct}%), ${summary.non_compliant} non-compliant vs minimum version ${params.min_version}`;

  const summaryKV = [
    `Total Devices: ${summary.total}`,
    `Compliant: ${summary.compliant}`,
    `Non-Compliant: ${summary.non_compliant}`,
    `Compliance %: ${summary.compliant_pct}%`,
    `Unique Versions: ${summary.unique_versions}`,
    `Minimum Required Version: ${params.min_version}`,
    enforcement.deadline ? `Enforcement Deadline: ${enforcement.deadline}` : null,
  ].filter(Boolean).join("\n");

  const dexHealthKV = fleetHealth
    ? [
        `Total Devices: ${fleetHealth.devices_total}`,
        `Connectivity %: ${fleetHealth.connectivity_pct}%`,
        `Breakdown: ${fleetHealth.breakdown.map(b => `${b.status}=${b.count}(${b.pct}%)`).join(", ")}`,
      ].join("\n")
    : "DEX Fleet Health data unavailable.";

  const enforcementList = [
    `Enforcement Gap: ${enforcement.gap}`,
    `Rollback Criteria: ${enforcement.rollback}`,
    `Split Tunnel Risks: ${enforcement.splitTunnelRisks.length} policy/policies with split tunnel configurations require review`,
    enforcement.deadline ? `Enforcement Deadline: ${enforcement.deadline}` : "Enforcement Deadline: Not set",
  ].join("\n");

  const sections = [
    `## Compliance Summary\n${summaryKV}`,
    `## Device Version Distribution\n${buildVersionDistributionCSV(versionGroups, summary.total, maxVersionRows)}`,
    `## Device Policy Enforcement Points\n${buildPoliciesCSV(policies)}`,
    `## Version Posture Rules\n${buildPostureRulesCSV(postureRules)}`,
    `## DEX Fleet Health Baseline\n${dexHealthKV}`,
    `## Enforcement Plan & Rollback Criteria\n${enforcementList}`,
  ];

  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const budget = getTokenBudget("concise", env);
  return enforceTokenBudget(content, budget, versionGroups.length, shown, 0);
}

function buildHints(
  summary: ComplianceSummary,
  postureRules: PostureRule[],
  splitTunnelRisks: PolicySummaryItem[],
  rollbackCriteria: string,
  minVersion: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "WARP client versions use YYYY.MM.MINOR format (e.g., 2024.1.0) — version comparison is performed via integer tuple [year, month, minor] for correct ordering",
    "Posture rules of type 'os_version' enforce OS version constraints; there is no dedicated WARP client version posture rule type — WARP version enforcement must be configured at the device policy level",
    "Split tunnel exclude mode routes listed addresses outside WARP; include mode routes ONLY listed addresses through WARP — both modes must be reviewed before enforcement to avoid routing disruption for compliant devices",
  ];
  if (summary.non_compliant > 0) {
    hints.push(
      `${summary.non_compliant} of ${summary.total} devices (${100 - summary.compliant_pct}%) are below the minimum required version ${minVersion}`,
    );
  }
  if (postureRules.length === 0) {
    hints.push(
      "No posture rules with version enforcement found — non-compliant devices will not be automatically blocked from accessing resources until posture rules are created",
    );
  }
  if (splitTunnelRisks.length > 0) {
    hints.push(
      `${splitTunnelRisks.length} device policies have split tunnel configurations requiring manual review before enforcement to avoid connectivity disruption`,
    );
  }
  if (rollbackCriteria.startsWith("HIGH_RISK")) {
    hints.push(
      "High enforcement risk detected: over 50% of fleet is non-compliant — consider a phased rollout with an extended deadline before enforcing the minimum version",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const fleetVersionComplianceHandler = async (
  params: FleetVersionComplianceParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch data (Tier B — 4 parallel calls with Promise.allSettled)
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchDevices(ctx, params.account_id),
    fetchPolicies(ctx, params.account_id),
    fetchPostureRules(ctx, params.account_id),
    fetchFleetStatus(ctx, params.account_id),
  ]);

  // CRITICAL calls — re-raise on failure
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;

  // ENRICHMENT call — degrade gracefully
  const degraded: string[] = [];
  if (r4.status === "rejected") degraded.push("DexFleetStatus");

  // Step 2: Transform (t1–t6)
  let devices = (r1.value.result ?? []).filter(d => !d.deleted);
  if (params.os_filter) {
    const osFilter = params.os_filter.toLowerCase();
    devices = devices.filter(d => (d.os_distro_name ?? "").toLowerCase() === osFilter);
  }

  const { compliance_summary, version_groups } = computeVersionCompliance(devices, params.min_version);
  const policy_summary = extractPolicySummary(r2.value.result ?? []);
  const version_posture_rules = filterVersionPostureRules(r3.value.result ?? []);
  const fleet_health = extractFleetHealth(r4.status === "fulfilled" ? r4.value : null);
  const split_tunnel_risks = policy_summary.filter(p => p.split_tunnel_entry_count > 0);
  const enforcement_gap = version_posture_rules.length === 0 ? "NO_POSTURE_ENFORCEMENT" : "POSTURE_RULES_PRESENT";
  const rollback_criteria = computeRollbackCriteria(compliance_summary);
  const enforcement_deadline = params.enforcement_deadline ?? null;

  // Step 3: Format output
  const { content: trimmed, pagination } = buildOutputContent(
    params, compliance_summary, version_groups, policy_summary,
    version_posture_rules, fleet_health,
    { gap: enforcement_gap, rollback: rollback_criteria, deadline: enforcement_deadline, splitTunnelRisks: split_tunnel_risks },
    ctx.env,
  );

  // Step 4: Hints
  const hints = buildHints(
    compliance_summary, version_posture_rules, split_tunnel_risks,
    rollback_criteria, params.min_version, degraded,
  );

  return { content: trimmed, hints, pagination };
};
