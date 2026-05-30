import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import type {
  DlpViolationTriageParams,
  PayloadLogConfig,
  ProfileFpAnalysisResult,
  SourceDeviceItem,
  GatewayRuleItem,
  TriageVerdictResult,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── API response types ───────────────────────────────────────────

interface PayloadLogApiResult {
  enabled: boolean;
  public_key: string;
}

interface DlpProfileApiResult {
  id: string;
  name: string;
  type: string;
  description: string;
  entries?: Array<{
    id: string;
    name: string;
    type: string;
    enabled: boolean;
    pattern?: { regex?: string; validation?: string } | null;
  }> | null;
}

interface DeviceApiItem {
  id: string;
  name: string;
  user?: { email?: string; id?: string; name?: string } | null;
  device_type: string;
  os_version: string;
  last_seen: string;
  enrolled_at: string;
  serial_number: string;
  ip: string;
}

interface GatewayRuleApiItem {
  id: string;
  name: string;
  action: string;
  enabled: boolean;
  precedence: number;
  traffic: string;
  filters?: string[] | null;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchPayloadLogConfig(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PayloadLogApiResult>> {
  return ctx.provider.get<PayloadLogApiResult>(
    `/accounts/${accountId}/dlp/payload_log`,
  );
}

async function fetchDlpProfile(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  profileId: string,
): Promise<CloudflareResponse<DlpProfileApiResult>> {
  return ctx.provider.get<DlpProfileApiResult>(
    `/accounts/${accountId}/dlp/profiles/${profileId}`,
  );
}

async function fetchDevices(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DeviceApiItem[]>> {
  return ctx.provider.get<DeviceApiItem[]>(
    `/accounts/${accountId}/devices`,
  );
}

async function fetchGatewayRules(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<GatewayRuleApiItem[]>> {
  return ctx.provider.get<GatewayRuleApiItem[]>(
    `/accounts/${accountId}/gateway/rules`,
  );
}

// ─── Transformation helpers ───────────────────────────────────────

type RawProfileEntry = {
  type: string;
  pattern?: { regex?: string; validation?: string } | null;
};

function computeFpAnalysis(
  profileId: string,
  profileName: string,
  profileType: string,
  rawEntries: RawProfileEntry[],
): ProfileFpAnalysisResult {
  const entries = rawEntries ?? [];
  const total_entries = entries.length;

  if (total_entries === 0) {
    return {
      profile_id: profileId,
      profile_name: profileName,
      profile_type: profileType,
      total_entries: 0,
      predefined_entries: 0,
      validated_entries: 0,
      fp_score: 0.5,
      fp_likelihood_label: "MEDIUM",
    };
  }

  const predefined_entries = entries.filter((e) => e.type === "predefined").length;
  const validated_entries = entries.filter(
    (e) => e.pattern?.validation !== "" && e.pattern?.validation != null,
  ).length;

  const raw_score =
    (predefined_entries / total_entries) * 0.6 +
    (1 - validated_entries / total_entries) * 0.4;
  const fp_score = Math.round(raw_score * 100) / 100;

  let fp_likelihood_label: string;
  if (fp_score >= 0.7) fp_likelihood_label = "HIGH";
  else if (fp_score >= 0.4) fp_likelihood_label = "MEDIUM";
  else fp_likelihood_label = "LOW";

  return {
    profile_id: profileId,
    profile_name: profileName,
    profile_type: profileType,
    total_entries,
    predefined_entries,
    validated_entries,
    fp_score,
    fp_likelihood_label,
  };
}

function filterSourceDevices(
  rawDevices: DeviceApiItem[],
  userEmail: string | null,
): SourceDeviceItem[] {
  const toItem = (d: DeviceApiItem): SourceDeviceItem => ({
    id: d.id,
    name: d.name,
    user_email: d.user?.email ?? "",
    user_name: d.user?.name ?? "",
    device_type: d.device_type,
    os_version: d.os_version,
    last_seen: d.last_seen,
    enrolled_at: d.enrolled_at,
    serial_number: d.serial_number,
    ip: d.ip,
  });

  if (userEmail) {
    return rawDevices
      .filter((d) => (d.user?.email ?? "").toLowerCase() === userEmail.toLowerCase())
      .map(toItem);
  }

  return rawDevices
    .slice()
    .sort((a, b) => new Date(b.last_seen).getTime() - new Date(a.last_seen).getTime())
    .slice(0, 20)
    .map(toItem);
}

function filterGatewayRules(
  rawRules: GatewayRuleApiItem[],
): GatewayRuleItem[] {
  return rawRules
    .filter((r) => {
      const hasHttpFilter = Array.isArray(r.filters) ? r.filters.includes("http") : true;
      const hasDlpAction = r.action === "block" || r.action === "isolate" || r.action === "audit";
      return hasHttpFilter && hasDlpAction;
    })
    .sort((a, b) => a.precedence - b.precedence)
    .map((r) => ({
      id: r.id,
      name: r.name,
      action: r.action,
      enabled: r.enabled,
      precedence: r.precedence,
      traffic: r.traffic,
      filters: Array.isArray(r.filters) ? r.filters : [],
    }));
}

function computeTriageVerdict(
  payloadLogConfig: PayloadLogConfig,
  fpAnalysis: ProfileFpAnalysisResult,
  sourceDevices: SourceDeviceItem[],
  dlpGatewayRules: GatewayRuleItem[],
  activeDlpRuleCount: number,
  userEmail: string | null,
): TriageVerdictResult {
  let tentative_verdict: string;
  if (fpAnalysis.fp_likelihood_label === "HIGH") tentative_verdict = "FALSE_POSITIVE";
  else if (fpAnalysis.fp_likelihood_label === "LOW") tentative_verdict = "TRUE_POSITIVE";
  else tentative_verdict = "INCONCLUSIVE";

  const evidence_notes: string[] = [];
  if (sourceDevices.length > 0) {
    evidence_notes.push(
      "Source device(s) identified: " +
        sourceDevices.map((d) => d.name + " (" + d.user_email + ")").join(", "),
    );
  }
  if (sourceDevices.length === 0 && userEmail) {
    evidence_notes.push(
      "No enrolled device found for user " + userEmail + " — possible unenrolled or external source",
    );
  }
  if (sourceDevices.length === 0 && !userEmail) {
    evidence_notes.push("No user email provided — source device could not be identified");
  }
  if (activeDlpRuleCount > 0) {
    evidence_notes.push(
      "Active HTTP gateway enforcement rules: " +
        dlpGatewayRules
          .filter((r) => r.enabled)
          .map((r) => r.name + " [" + r.action + "]")
          .join(", "),
    );
  }
  if (activeDlpRuleCount === 0) {
    evidence_notes.push(
      "No active HTTP gateway DLP enforcement rules found — verify gateway inspection configuration",
    );
  }
  if (!payloadLogConfig.enabled) {
    evidence_notes.push(
      "WARNING: Payload logging disabled on this account — violation event payloads are unavailable; triage is based on profile configuration only",
    );
  }

  let verdict: string;
  if (tentative_verdict === "TRUE_POSITIVE" && sourceDevices.length > 0) {
    verdict = "TRUE_POSITIVE";
  } else if (tentative_verdict === "TRUE_POSITIVE" && sourceDevices.length === 0) {
    verdict = "INCONCLUSIVE";
  } else if (tentative_verdict === "FALSE_POSITIVE" && activeDlpRuleCount === 0) {
    verdict = "INCONCLUSIVE";
  } else {
    verdict = tentative_verdict;
  }

  let recommended_action: string;
  if (verdict === "TRUE_POSITIVE") {
    recommended_action =
      "Escalate: initiate breach notification procedure and document evidence for audit trail";
  } else if (verdict === "FALSE_POSITIVE") {
    recommended_action =
      "Archive alert: review and refine triggering profile entry patterns to reduce noise";
  } else {
    recommended_action =
      "Manual review required: insufficient evidence for automated determination — escalate to senior analyst";
  }

  return {
    verdict,
    fp_likelihood_label: fpAnalysis.fp_likelihood_label,
    fp_score: fpAnalysis.fp_score,
    evidence_notes,
    recommended_action,
    payload_logging_enabled: payloadLogConfig.enabled,
    source_device_count: sourceDevices.length,
    active_dlp_rule_count: activeDlpRuleCount,
  };
}

// ─── Handler ──────────────────────────────────────────────────────

export const dlpViolationTriageHandler = async (
  params: DlpViolationTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch all data in parallel
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchPayloadLogConfig(ctx, params.account_id),
    fetchDlpProfile(ctx, params.account_id, params.profile_id),
    fetchDevices(ctx, params.account_id),
    fetchGatewayRules(ctx, params.account_id),
  ]);

  // CRITICAL calls must succeed
  const payloadLogResult = r1.status === "fulfilled" ? r1.value.result : null;
  const profileResult = r2.status === "fulfilled" ? r2.value.result : null;

  if (!payloadLogResult) throw noDataError("DlpViolation", "payload log config fetch");
  if (!profileResult) throw noDataError("DlpProfile", "DLP profile fetch");

  // ENRICHMENT calls degrade gracefully
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Device");
  if (r4.status === "rejected") degraded.push("ZeroTrustGateway");
  const rawDevices: DeviceApiItem[] = (r3.status === "fulfilled" ? r3.value?.result : null) ?? [];
  const rawRules: GatewayRuleApiItem[] = (r4.status === "fulfilled" ? r4.value?.result : null) ?? [];

  // Step 2: Transform
  const payload_log_config: PayloadLogConfig = {
    enabled: payloadLogResult.enabled,
    public_key: payloadLogResult.public_key,
  };

  const profile_fp_analysis = computeFpAnalysis(
    profileResult.id,
    profileResult.name,
    profileResult.type,
    profileResult.entries ?? [],
  );

  const source_devices = filterSourceDevices(rawDevices, params.user_email);
  const dlp_gateway_rules = filterGatewayRules(rawRules);
  const active_dlp_rule_count = dlp_gateway_rules.filter((r) => r.enabled).length;

  const triage_verdict = computeTriageVerdict(
    payload_log_config,
    profile_fp_analysis,
    source_devices,
    dlp_gateway_rules,
    active_dlp_rule_count,
    params.user_email,
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxDeviceRows = getMaxResults("concise");
  const shownDevices = source_devices.slice(0, maxDeviceRows);

  // Section 1: Triage Overview
  const overviewSection = [
    `## Triage Overview`,
    `Verdict: ${triage_verdict.verdict}`,
    `FP Likelihood: ${triage_verdict.fp_likelihood_label}`,
    `FP Score: ${triage_verdict.fp_score}`,
    `Payload Logging: ${triage_verdict.payload_logging_enabled}`,
    `Source Devices: ${triage_verdict.source_device_count}`,
    `Active Gateway Rules: ${triage_verdict.active_dlp_rule_count}`,
    `Recommended Action: ${triage_verdict.recommended_action}`,
  ].join("\n");

  // Section 2: DLP Profile Analysis
  const profileRow: Record<string, string> = {
    "Profile Name": profile_fp_analysis.profile_name,
    "Type": profile_fp_analysis.profile_type,
    "Total Entries": String(profile_fp_analysis.total_entries),
    "Predefined Entries": String(profile_fp_analysis.predefined_entries),
    "Validated Entries": String(profile_fp_analysis.validated_entries),
    "FP Score": String(profile_fp_analysis.fp_score),
    "FP Likelihood": profile_fp_analysis.fp_likelihood_label,
  };
  const profileCsv = formatCSV(
    ["Profile Name", "Type", "Total Entries", "Predefined Entries", "Validated Entries", "FP Score", "FP Likelihood"],
    [profileRow],
  );
  const profileSection = `## DLP Profile Analysis\n${profileCsv}`;

  // Section 3: Source Devices
  const deviceHeaders = ["Device Name", "User Email", "User Name", "Device Type", "OS Version", "Last Seen", "Serial Number"];
  const deviceRows: Record<string, string>[] = shownDevices.map((d) => ({
    "Device Name": d.name,
    "User Email": d.user_email,
    "User Name": d.user_name,
    "Device Type": d.device_type,
    "OS Version": d.os_version,
    "Last Seen": d.last_seen,
    "Serial Number": d.serial_number,
  }));
  const deviceCsv =
    deviceRows.length > 0
      ? formatCSV(deviceHeaders, deviceRows)
      : "(no enrolled devices found)";
  const deviceSection = `## Source Devices\n${deviceCsv}`;

  // Section 4: Relevant Gateway Rules
  const ruleHeaders = ["Rule Name", "Action", "Enabled", "Precedence", "Traffic Filter", "Filters"];
  const ruleRows: Record<string, string>[] = dlp_gateway_rules.map((r) => ({
    "Rule Name": r.name,
    "Action": r.action,
    "Enabled": String(r.enabled),
    "Precedence": String(r.precedence),
    "Traffic Filter": r.traffic,
    "Filters": r.filters.join(", "),
  }));
  const ruleCsv =
    ruleRows.length > 0
      ? formatCSV(ruleHeaders, ruleRows)
      : "(no active HTTP DLP gateway rules found)";
  const rulesSection = `## Relevant Gateway Rules\n${ruleCsv}`;

  // Section 5: TP/FP Determination
  const evidenceList = triage_verdict.evidence_notes.map((n) => `- ${n}`).join("\n");
  const determinationSection = [
    `## TP/FP Determination`,
    `Verdict: ${triage_verdict.verdict}`,
    `Recommended Action: ${triage_verdict.recommended_action}`,
    ``,
    `Evidence:`,
    evidenceList,
  ].join("\n");

  const contextLine =
    `DLP violation triage for account ${params.account_id} — profile: ${profile_fp_analysis.profile_name}` +
    ` | verdict: ${triage_verdict.verdict}` +
    ` | FP likelihood: ${triage_verdict.fp_likelihood_label}` +
    ` | source devices: ${triage_verdict.source_device_count}`;

  const content = [contextLine, overviewSection, profileSection, deviceSection, rulesSection, determinationSection].join("\n\n");

  const totalItems = source_devices.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownDevices.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "DLP profile types: 'custom' (user-defined regex patterns) and 'predefined' (built-in Cloudflare detection patterns). Predefined entries have historically higher false positive rates.",
    "Pattern validation methods (e.g., 'luhn' for credit card numbers) apply algorithmic checks beyond regex matching, significantly reducing false positive likelihood for numeric patterns.",
    "Gateway rule actions relevant to DLP enforcement: 'block' (denies traffic), 'isolate' (routes to browser isolation), 'audit' (logs without blocking). Rules without these actions do not enforce DLP.",
    "Payload logging must be enabled on the account for violation event payloads to be available. When disabled, only profile configuration and device/gateway context can be analyzed.",
  ];

  if (!payload_log_config.enabled) {
    hints.push(
      `Payload logging is currently DISABLED on this account. Violation event payload details are unavailable. Enable payload logging at /accounts/${params.account_id}/dlp/payload_log to improve future triage fidelity.`,
    );
  }
  if (source_devices.length === 0 && params.user_email) {
    hints.push(
      `No enrolled WARP device found for user ${params.user_email}. The violation may originate from an unenrolled device, a non-WARP client, or an external actor — increases true positive likelihood.`,
    );
  }
  if (active_dlp_rule_count === 0) {
    hints.push(
      "No active HTTP gateway rules with DLP enforcement actions (block/isolate/audit) were found. Verify that gateway HTTP inspection is properly configured to enforce DLP profiles.",
    );
  }
  if (triage_verdict.verdict === "TRUE_POSITIVE") {
    hints.push(
      "TRUE POSITIVE determination: Initiate breach notification procedure per compliance policy. All evidence_notes should be included in the incident ticket for audit trail.",
    );
  }
  if (triage_verdict.verdict === "FALSE_POSITIVE") {
    hints.push(
      "FALSE POSITIVE determination: Consider refining the triggering profile entry patterns. Review entry specificity, add exclusion entries, or enable pattern validation to reduce noise.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
