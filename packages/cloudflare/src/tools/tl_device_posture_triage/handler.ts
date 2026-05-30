import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { DevicePostureTriageInput } from "./schema.js";
void DevicePostureTriageInput;
import type {
  DevicePostureTriageParams,
  EnrichedDevice,
  RuleConfig,
  ReferencedIntegration,
  RootCauseAnalysis,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Internal API response types ─────────────────────────────────

interface DevicePostureEntry {
  id: string;
  check: { passed: boolean };
}

interface DeviceRecord {
  id: string;
  name: string;
  os_version: string;
  client_version: string;
  last_seen: string;
  posture: DevicePostureEntry[];
}

interface FleetDevice {
  deviceId: string;
  status: string;
  colo: string;
  timestamp: string;
}

interface PostureRuleResult {
  id: string;
  name: string;
  type: string;
  description: string;
  input: { integration_id: string | null; operator: string | null; value: string | null };
  schedule: string;
  expiration: string;
}

interface PostureIntegration {
  id: string;
  name: string;
  type: string;
  interval: string;
  config: Record<string, string> | null;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDevices(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DeviceRecord[]>> {
  return ctx.provider.get<DeviceRecord[]>(
    `/accounts/${accountId}/devices`,
  );
}

async function fetchPostureRule(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  ruleId: string,
): Promise<CloudflareResponse<PostureRuleResult>> {
  return ctx.provider.get<PostureRuleResult>(
    `/accounts/${accountId}/devices/posture/${ruleId}`,
  );
}

async function fetchPostureIntegrations(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PostureIntegration[]>> {
  return ctx.provider.get<PostureIntegration[]>(
    `/accounts/${accountId}/devices/posture/integration`,
  );
}

async function fetchFleetStatus(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<FleetDevice[]>> {
  return ctx.provider.get<FleetDevice[]>(
    `/accounts/${accountId}/dex/fleet-status/devices`,
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function filterAffectedDevices(
  allDevices: DeviceRecord[],
  params: DevicePostureTriageParams,
): DeviceRecord[] {
  let devices = allDevices.filter((device) => {
    const entry = device.posture?.find((p) => p.id === params.rule_id);
    return entry?.check?.passed === false;
  });
  if (params.device_ids && params.device_ids.length > 0) {
    const idSet = new Set(params.device_ids);
    devices = devices.filter((d) => idSet.has(d.id));
  }
  if (params.os_version_filter) {
    const prefix = params.os_version_filter;
    devices = devices.filter((d) => d.os_version?.startsWith(prefix));
  }
  return devices;
}

function extractReferencedIntegration(
  integrations: PostureIntegration[],
  integrationId: string | null,
): ReferencedIntegration | null {
  if (!integrationId) return null;
  const found = integrations.find((i) => i.id === integrationId);
  if (!found) return null;
  return {
    id: found.id,
    name: found.name,
    type: found.type,
    interval: found.interval,
    has_config: found.config !== null && Object.keys(found.config ?? {}).length > 0,
  };
}

function buildEnrichedDevices(
  affectedDevices: DeviceRecord[],
  fleetDevices: FleetDevice[],
): EnrichedDevice[] {
  const fleetMap = new Map(fleetDevices.map((fd) => [fd.deviceId, fd]));
  return affectedDevices.map((device) => {
    const fleet = fleetMap.get(device.id);
    return {
      id: device.id,
      name: device.name,
      os_version: device.os_version ?? "",
      warp_version: device.client_version ?? "",
      last_seen: device.last_seen ?? "",
      connection_status: fleet?.status ?? "unknown",
      colo: fleet?.colo ?? null,
      fleet_timestamp: fleet?.timestamp ?? null,
    };
  });
}

function computeRootCause(
  referencedIntegration: ReferencedIntegration | null,
  enrichedDevices: EnrichedDevice[],
): RootCauseAnalysis {
  const totalAffected = enrichedDevices.length;
  const connectedCount = enrichedDevices.filter((d) => d.connection_status === "connected").length;
  const disconnectedCount = enrichedDevices.filter((d) => d.connection_status === "disconnected").length;

  let rootCause: string;
  let confidence: string;
  let recommendation: string;

  if (referencedIntegration !== null && referencedIntegration.has_config === false) {
    rootCause = "INTEGRATION_MISCONFIGURED";
    confidence = "HIGH";
    recommendation =
      "Inspect and update integration credentials in the Cloudflare Zero Trust dashboard under Settings > WARP Client > Device posture integrations";
  } else if (totalAffected > 0 && disconnectedCount / totalAffected >= 0.8) {
    rootCause = "INTEGRATION_BREAKAGE";
    confidence = "MEDIUM";
    recommendation =
      "Verify third-party integration endpoint connectivity and re-authenticate the integration; check if the integration provider API is reachable";
  } else if (totalAffected > 0 && connectedCount / totalAffected >= 0.8) {
    rootCause = "GENUINE_NON_COMPLIANCE";
    confidence = "HIGH";
    recommendation =
      "Review failing posture rule criteria and remediate each non-compliant device individually; check OS state, installed applications, or disk encryption status";
  } else {
    rootCause = "UNDETERMINED";
    confidence = "LOW";
    recommendation =
      "Manually review individual device posture logs; mixed connectivity pattern prevents automated root cause isolation.";
  }

  return {
    total_affected: totalAffected,
    connected_count: connectedCount,
    disconnected_count: disconnectedCount,
    root_cause: rootCause,
    confidence,
    recommendation,
  };
}

function buildOutputContent(
  ruleConfig: RuleConfig,
  shown: EnrichedDevice[],
  referencedIntegration: ReferencedIntegration | null,
  analysis: RootCauseAnalysis,
  degraded: string[],
  total: number,
  ruleId: string,
): string {
  const ruleConfigSection = [
    `ID: ${ruleConfig.id}`,
    `Name: ${ruleConfig.name}`,
    `Type: ${ruleConfig.type}`,
    `Description: ${ruleConfig.description}`,
    `Integration ID: ${ruleConfig.integration_id ?? "N/A"}`,
    `Operator: ${ruleConfig.operator ?? "N/A"}`,
    `Value: ${ruleConfig.value ?? "N/A"}`,
    `Schedule: ${ruleConfig.schedule}`,
    `Expiration: ${ruleConfig.expiration || "N/A"}`,
  ].join("\n");

  let affectedDevicesSection: string;
  if (shown.length === 0) {
    affectedDevicesSection = "No affected devices found.";
  } else {
    const headers = [
      "Device ID", "Name", "OS Version", "WARP Version",
      "Last Seen", "Connection Status", "Colo",
    ];
    const tableRows: Record<string, string>[] = shown.map((d) => ({
      "Device ID": d.id,
      "Name": d.name,
      "OS Version": d.os_version,
      "WARP Version": d.warp_version,
      "Last Seen": d.last_seen,
      "Connection Status": d.connection_status,
      "Colo": d.colo ?? "",
    }));
    affectedDevicesSection = formatCSV(headers, tableRows);
  }

  const integrationHealthSection =
    referencedIntegration === null
      ? "No integration referenced by this posture rule."
      : [
          `ID: ${referencedIntegration.id}`,
          `Name: ${referencedIntegration.name}`,
          `Type: ${referencedIntegration.type}`,
          `Interval: ${referencedIntegration.interval}`,
          `Has Config: ${referencedIntegration.has_config}`,
        ].join("\n");

  const rootCauseSection = [
    `Root Cause: ${analysis.root_cause}`,
    `Confidence: ${analysis.confidence}`,
    `Total Affected: ${analysis.total_affected}`,
    `Connected: ${analysis.connected_count}`,
    `Disconnected: ${analysis.disconnected_count}`,
    `Recommendation: ${analysis.recommendation}`,
  ].join("\n");

  const contextLine = `Showing ${total} devices failing posture rule ${ruleId} | Root cause: ${analysis.root_cause} (confidence: ${analysis.confidence})`;

  return [
    contextLine,
    "",
    "## Posture Rule Configuration",
    ruleConfigSection,
    "",
    "## Affected Devices",
    affectedDevicesSection,
    "",
    "## Integration Health",
    integrationHealthSection,
    "",
    "## Root Cause Determination",
    rootCauseSection,
    ...(degraded.length > 0
      ? ["", `Note: Partial data — ${degraded.join(", ")} API(s) unavailable`]
      : []),
  ].join("\n");
}

function buildHints(
  analysis: RootCauseAnalysis,
  referencedIntegration: ReferencedIntegration | null,
  degraded: string[],
  ruleId: string,
): string[] {
  const hints: string[] = [
    "Device posture rule types include: file, application, serial_number, os_version, disk_encryption, firewall, domain_joined, client_certificate, kolide, crowdstrike_s2s, sentinelone, tanium, workspace_one, intune.",
    "Posture check result: passed=true means the device meets the rule requirement; passed=false means the device is non-compliant for that rule.",
    "DEX fleet connection_status values: 'connected' = device currently has an active WARP tunnel; 'disconnected' = WARP tunnel is not active on the device.",
  ];

  if (analysis.total_affected === 0) {
    hints.push(
      `No devices are currently failing posture rule ${ruleId}. The alert may have resolved or the rule_id may be incorrect.`,
    );
  }
  if (analysis.total_affected > 10) {
    hints.push(
      `${analysis.total_affected} devices are failing this posture rule simultaneously — a large count strongly suggests an integration-level breakage rather than individual device issues.`,
    );
  }
  if (referencedIntegration === null) {
    hints.push(
      "This posture rule does not reference a third-party integration; failures are based on native OS or application state checks and are unlikely caused by integration breakage.",
    );
  }
  if (analysis.root_cause === "INTEGRATION_BREAKAGE") {
    hints.push(
      "Check integration credentials and API connectivity; re-authenticate or rotate client secrets in the Cloudflare Zero Trust integration settings.",
    );
  }
  if (analysis.disconnected_count > 0 && analysis.root_cause === "GENUINE_NON_COMPLIANCE") {
    hints.push(
      `${analysis.disconnected_count} affected device(s) are currently disconnected from WARP — posture checks cannot re-evaluate until WARP reconnects on those devices.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const devicePostureTriageHandler = async (
  rawParams: DevicePostureTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DevicePostureTriageParams;

  // Step 1: Fetch all data in parallel
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchDevices(ctx, params.account_id),
    fetchPostureRule(ctx, params.account_id, params.rule_id),
    fetchPostureIntegrations(ctx, params.account_id),
    fetchFleetStatus(ctx, params.account_id),
  ]);

  // CRITICAL: c1 and c2 must succeed
  if (r1.status === "rejected") throw r1.reason as unknown as Error;
  if (r2.status === "rejected") throw r2.reason as unknown as Error;

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("PostureIntegration");
  if (r4.status === "rejected") degraded.push("FleetStatus");

  // t1: Extract rule config
  const ruleResult = r2.value.result;
  if (!ruleResult) throw noDataError("PostureRule", "posture rule result is empty");
  const ruleConfig: RuleConfig = {
    id: ruleResult.id,
    name: ruleResult.name,
    type: ruleResult.type,
    description: ruleResult.description,
    integration_id: ruleResult.input?.integration_id ?? null,
    operator: ruleResult.input?.operator ?? null,
    value: ruleResult.input?.value ?? null,
    schedule: ruleResult.schedule,
    expiration: ruleResult.expiration,
  };

  // t2: Filter affected devices
  const allDevices: DeviceRecord[] = r1.value.result ?? [];
  if (allDevices.length === 0) throw noDataError("Device", "no devices found in account");
  const affectedDevices = filterAffectedDevices(allDevices, params);

  // t3: Extract referenced integration
  const integrations: PostureIntegration[] =
    r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  const referencedIntegration = extractReferencedIntegration(
    integrations,
    ruleConfig.integration_id,
  );

  // t4: Join with fleet devices
  const fleetDevices: FleetDevice[] =
    r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  const enrichedDevices = buildEnrichedDevices(affectedDevices, fleetDevices);

  // t5: Compute root cause
  const analysis = computeRootCause(referencedIntegration, enrichedDevices);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enrichedDevices.length;
  const shown = enrichedDevices.slice(0, maxResults);

  const rawContent = buildOutputContent(
    ruleConfig,
    shown,
    referencedIntegration,
    analysis,
    degraded,
    total,
    params.rule_id,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(
    rawContent, budget, total, shown.length, 0,
  );

  // Step 4: Hints
  const hints = buildHints(analysis, referencedIntegration, degraded, params.rule_id);

  return { content: trimmed, hints, pagination };
};

// Re-export schema for server registration
export { DevicePostureTriageInput };
