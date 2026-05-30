import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { AlertGroupingDiagnosisInput } from "./schema.js";
import type { AlertGroupingDiagnosisParams } from "./types.js";
import type {
  ServiceListResponse,
  ServiceDetail,
  ServiceDetailResponse,
  AlertGroupingSettingRef,
  AlertGroupingSettingsListResponse,
  AlertGroupingSettingDetail,
  AlertGroupingSettingDetailResponse,
  DiagnosisPayload,
} from "./types.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchServices(
  ctx: ToolContext<PagerDutyClient>,
  serviceName: string,
): Promise<ServiceListResponse> {
  return ctx.provider.get<ServiceListResponse>("/services", { query: serviceName });
}

async function fetchServiceDetail(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<ServiceDetailResponse> {
  return ctx.provider.get<ServiceDetailResponse>(`/services/${serviceId}`);
}

async function fetchAlertGroupingSettings(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<AlertGroupingSettingsListResponse> {
  return ctx.provider.get<AlertGroupingSettingsListResponse>(
    "/alert_grouping_settings",
    { "service_ids[]": serviceId },
  );
}

async function fetchAlertGroupingSettingDetail(
  ctx: ToolContext<PagerDutyClient>,
  settingId: string,
): Promise<AlertGroupingSettingDetailResponse> {
  return ctx.provider.get<AlertGroupingSettingDetailResponse>(
    `/alert_grouping_settings/${settingId}`,
  );
}

// ─── Resolve helpers (t1) ─────────────────────────────────────────

async function resolveServiceId(
  ctx: ToolContext<PagerDutyClient>,
  params: AlertGroupingDiagnosisParams,
): Promise<string> {
  if (params.service_id) return params.service_id;
  const resp = await fetchServices(ctx, params.service_name);
  if (resp.services.length === 0) {
    throw noDataError("Service", params.service_name);
  }
  const matched =
    resp.services.find(
      (s) => s.name.toLowerCase() === params.service_name.toLowerCase(),
    ) ?? resp.services[0]!;
  return matched.id;
}

// ─── Transform helpers (t5, t6) ───────────────────────────────────

function buildDiagnosisPayload(
  svc: ServiceDetail,
  grouping: AlertGroupingSettingDetail | null,
): DiagnosisPayload {
  return {
    service: {
      id: svc.id,
      name: svc.name,
      description: svc.description ?? "",
      status: svc.status,
      alert_creation: svc.alert_creation,
      incident_urgency_rule_type: svc.incident_urgency_rule?.type ?? "unknown",
      escalation_policy_name: svc.escalation_policy?.name ?? "",
      team_names: (svc.teams ?? []).map((t) => t.name),
      created_at: svc.created_at,
    },
    grouping,
    has_grouping_setting: grouping !== null,
  };
}

function computeDiagnosisFindings(payload: DiagnosisPayload): string[] {
  const findings: string[] = [];
  if (!payload.has_grouping_setting) {
    findings.push(
      "No alert grouping setting is configured for this service — alerts fall back to account-level default behavior.",
    );
    return findings;
  }
  const g = payload.grouping!;
  if (g.type === "time" && (g.config.time_window === 0 || g.config.time_window === null)) {
    findings.push(
      "Time-window grouping is enabled but time_window is 0 or unset — alerts are not being grouped.",
    );
  }
  if (g.type === "content_based" && g.config.fields.length === 0) {
    findings.push(
      "Content-based grouping is configured but no matching fields are specified — grouping is effectively disabled.",
    );
  }
  if (payload.service.status === "disabled") {
    findings.push(
      "Service is currently disabled — no new incidents or alerts will be created.",
    );
  }
  if (findings.length === 0) {
    findings.push(
      `Alert grouping configuration appears valid for the current strategy: ${g.type}. No misconfigurations detected.`,
    );
  }
  return findings;
}

// ─── Format helpers ───────────────────────────────────────────────

function buildServiceOverview(payload: DiagnosisPayload): string {
  const svc = payload.service;
  return [
    `Service ID: ${svc.id}`,
    `Name: ${svc.name}`,
    `Description: ${svc.description || "(none)"}`,
    `Status: ${svc.status}`,
    `Alert Creation: ${svc.alert_creation}`,
    `Incident Urgency Rule: ${svc.incident_urgency_rule_type}`,
    `Escalation Policy: ${svc.escalation_policy_name}`,
    `Teams: ${svc.team_names.join(", ") || "(none)"}`,
    `Created At: ${svc.created_at}`,
  ].join("\n");
}

function buildGroupingConfig(payload: DiagnosisPayload): string {
  if (!payload.has_grouping_setting) {
    return "No alert grouping setting configured for this service.";
  }
  const g = payload.grouping!;
  const tw = g.config.time_window !== null ? `${g.config.time_window}s` : "(none)";
  const fields = g.config.fields.length > 0 ? g.config.fields.join(", ") : "(none)";
  return [
    `Setting ID: ${g.id}`,
    `Setting Name: ${g.name}`,
    `Type: ${g.type}`,
    `Time Window: ${tw}`,
    `Aggregate: ${g.config.aggregate ?? "(none)"}`,
    `Fields: ${fields}`,
  ].join("\n");
}

function buildContent(
  contextLine: string,
  payload: DiagnosisPayload,
  findings: string[],
): string {
  const findingsSection = findings.map((f) => `• ${f}`).join("\n");
  return [
    contextLine,
    "",
    "## Service Overview",
    buildServiceOverview(payload),
    "",
    "## Alert Grouping Configuration",
    buildGroupingConfig(payload),
    "",
    "## Diagnosis Findings",
    findingsSection,
  ].join("\n");
}

function buildHints(payload: DiagnosisPayload): string[] {
  const hints: string[] = [
    "Alert grouping types: 'intelligent' uses ML-based correlation, 'time' groups alerts within a fixed time window, 'content_based' groups alerts by matching specific field values.",
    "A missing alert_grouping_setting means the service uses the account-level default grouping behavior — this may cause alert storms if the default is permissive.",
    "Changes to alert grouping settings take effect immediately for new alerts only — alerts already open are unaffected by configuration changes.",
  ];
  if (!payload.has_grouping_setting) {
    hints.push(
      "No alert grouping setting found for this service. Create one via POST /alert_grouping_settings with service_id to explicitly control grouping behavior and reduce storm risk.",
    );
  }
  if (payload.grouping?.type === "time") {
    const tw = payload.grouping.config.time_window ?? 0;
    hints.push(
      `Time-window grouping is active with a ${tw}s window. To reduce alert storm noise, increase time_window or switch to 'intelligent' for ML-based auto-grouping.`,
    );
  }
  if (payload.grouping?.type === "content_based") {
    const fields =
      payload.grouping.config.fields.length > 0
        ? payload.grouping.config.fields.join(", ")
        : "(none)";
    hints.push(
      `Content-based grouping is active on fields: ${fields}. Verify these fields are consistently populated in incoming alerts — missing field values prevent grouping.`,
    );
  }
  if (payload.service.status === "active" && !payload.has_grouping_setting) {
    hints.push(
      "Service is active with no explicit grouping setting — alert storm risk is elevated. Configure an alert grouping strategy to reduce incident noise.",
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const alertGroupingDiagnosisHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AlertGroupingDiagnosisParams;
  validateRequiredString(params.service_name, "service_name");

  // Step 1: Resolve service ID — c1 (skipped if service_id provided) + t1
  const serviceId = await resolveServiceId(ctx, params);

  // Step 2: Fetch service detail — c2 (CRITICAL)
  const serviceResp = await fetchServiceDetail(ctx, serviceId);
  const svc = serviceResp.service;

  // Step 3: Fetch alert grouping settings — c3 (ENRICHMENT, graceful on failure)
  let groupingSettings: AlertGroupingSettingRef[] = [];
  try {
    const c3Resp = await fetchAlertGroupingSettings(ctx, svc.id);
    groupingSettings = c3Resp.alert_grouping_settings;
  } catch {
    groupingSettings = [];
  }

  // Step 4: Fetch grouping setting detail — c4 (ENRICHMENT, conditional on c3)
  let groupingDetail: AlertGroupingSettingDetail | null = null;
  if (groupingSettings.length > 0) {
    try {
      const c4Resp = await fetchAlertGroupingSettingDetail(ctx, groupingSettings[0]!.id);
      groupingDetail = c4Resp.alert_grouping_setting;
    } catch {
      groupingDetail = null;
    }
  }

  // Step 5: Build diagnosis payload — t5
  const payload = buildDiagnosisPayload(svc, groupingDetail);

  // Step 6: Compute diagnosis findings — t6
  const findings = computeDiagnosisFindings(payload);

  // Step 7: Format and enforce budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  void maxResults;
  const groupingType = payload.grouping?.type ?? "none";
  const contextLine =
    `Alert grouping diagnosis for service '${payload.service.name}' ` +
    `(ID: ${payload.service.id}) — grouping type: ${groupingType}`;
  const content = buildContent(contextLine, payload, findings);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // Step 8: Build hints
  const hints = buildHints(payload);

  return { content: trimmed, hints, pagination };
};

void AlertGroupingDiagnosisInput;
