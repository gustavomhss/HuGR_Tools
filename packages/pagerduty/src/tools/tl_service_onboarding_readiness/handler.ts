import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { ServiceOnboardingReadinessInput } from "./schema.js";
import type { ServiceOnboardingReadinessParams } from "./types.js";
import type {
  ServiceCustomFieldItem,
  EscalationPolicyItem,
  ServiceItem,
  AlertGroupingSettingItem,
  ServiceVerification,
  ReadinessCheck,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchCustomFields(ctx: ToolContext<PagerDutyClient>): Promise<ServiceCustomFieldItem[]> {
  const resp = await ctx.provider.get<{ custom_fields: ServiceCustomFieldItem[] }>(
    "/services/custom_fields",
  );
  return resp.custom_fields ?? [];
}

async function fetchEscalationPolicies(
  ctx: ToolContext<PagerDutyClient>,
  params: { team_id: string; policy_query?: string },
): Promise<EscalationPolicyItem[]> {
  const qp: Record<string, string> = { "team_ids[]": params.team_id };
  if (params.policy_query) qp["query"] = params.policy_query;
  const resp = await ctx.provider.get<{ escalation_policies: EscalationPolicyItem[] }>(
    "/escalation_policies",
    qp,
  );
  return resp.escalation_policies ?? [];
}

async function fetchService(ctx: ToolContext<PagerDutyClient>, serviceId: string): Promise<ServiceItem | null> {
  try {
    const resp = await ctx.provider.get<{ service: ServiceItem }>(`/services/${serviceId}`);
    return resp.service ?? null;
  } catch {
    return null;
  }
}

async function fetchAlertGroupingSettings(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<AlertGroupingSettingItem[]> {
  try {
    const resp = await ctx.provider.get<{ alert_grouping_settings: AlertGroupingSettingItem[] }>(
      "/alert_grouping_settings",
      { "service_ids[]": serviceId },
    );
    return resp.alert_grouping_settings ?? [];
  } catch {
    return [];
  }
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function sortCustomFields(fields: ServiceCustomFieldItem[]): ServiceCustomFieldItem[] {
  return [...fields].sort((a, b) => {
    if (a.required !== b.required) return a.required ? -1 : 1;
    return a.display_name.localeCompare(b.display_name);
  });
}

function sortEscalationPolicies(policies: EscalationPolicyItem[]): EscalationPolicyItem[] {
  return [...policies].sort((a, b) => a.name.localeCompare(b.name));
}

function buildServiceVerification(
  service: ServiceItem | null,
  alertGroupingSettings: AlertGroupingSettingItem[],
): ServiceVerification | null {
  if (service === null) return null;
  return {
    service_id: service.id,
    service_name: service.name,
    service_status: service.status,
    escalation_policy_id: service.escalation_policy?.id ?? null,
    escalation_policy_name: service.escalation_policy?.name ?? null,
    teams: service.teams,
    alert_grouping_configured: alertGroupingSettings.length > 0,
    alert_grouping_type: alertGroupingSettings[0]?.type ?? null,
    alert_grouping_time_window: alertGroupingSettings[0]?.config?.time_window ?? null,
  };
}

function computeReadinessChecklist(
  customFields: ServiceCustomFieldItem[],
  escalationPolicies: EscalationPolicyItem[],
  serviceVerification: ServiceVerification | null,
  teamId: string,
): ReadinessCheck[] {
  const requiredCount = customFields.filter((f) => f.required).length;
  const checks: ReadinessCheck[] = [
    {
      label: "Custom fields defined",
      status: customFields.length > 0 ? "PASS" : "FAIL",
      detail: `${customFields.length} field(s) defined, ${requiredCount} required`,
    },
    {
      label: "Escalation policy available",
      status: escalationPolicies.length > 0 ? "PASS" : "FAIL",
      detail: `${escalationPolicies.length} policy(ies) available for team ${teamId}`,
    },
  ];

  if (serviceVerification === null) {
    checks.push({ label: "Escalation policy assigned", status: "PENDING", detail: "Provide service_id to verify" });
    checks.push({ label: "Alert grouping configured", status: "PENDING", detail: "Provide service_id to verify" });
  } else {
    checks.push({
      label: "Escalation policy assigned",
      status: serviceVerification.escalation_policy_id ? "PASS" : "FAIL",
      detail: serviceVerification.escalation_policy_name ?? "Not assigned",
    });
    checks.push({
      label: "Alert grouping configured",
      status: serviceVerification.alert_grouping_configured ? "PASS" : "FAIL",
      detail: serviceVerification.alert_grouping_type ?? "Not configured",
    });
  }
  return checks;
}

function formatServiceVerification(sv: ServiceVerification): string {
  const lines = [
    `Service ID: ${sv.service_id}`,
    `Service Name: ${sv.service_name}`,
    `Status: ${sv.service_status}`,
    `Escalation Policy: ${sv.escalation_policy_name ?? "None"} (${sv.escalation_policy_id ?? "unassigned"})`,
    `Alert Grouping: ${sv.alert_grouping_configured ? `Configured (${sv.alert_grouping_type ?? "unknown"})` : "Not configured"}`,
  ];
  if (sv.alert_grouping_time_window !== null) {
    lines.push(`Alert Grouping Time Window: ${sv.alert_grouping_time_window}s`);
  }
  return lines.join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const serviceOnboardingReadinessHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ServiceOnboardingReadinessParams;
  validateRequiredString(params.team_id, "team_id");

  // Step 1: Fetch c1 and c2 in parallel (both CRITICAL)
  const [c1Result, c2Result] = await Promise.allSettled([
    fetchCustomFields(ctx),
    fetchEscalationPolicies(ctx, params),
  ]);

  if (c1Result.status === "rejected") throw c1Result.reason;
  if (c2Result.status === "rejected") throw c2Result.reason;

  // Step 2: Optional service verification (c3, then c4 only if c3 succeeds)
  let serviceData: ServiceItem | null = null;
  let alertGroupingSettings: AlertGroupingSettingItem[] = [];
  if (params.service_id) {
    serviceData = await fetchService(ctx, params.service_id);
    if (serviceData !== null) {
      alertGroupingSettings = await fetchAlertGroupingSettings(ctx, params.service_id);
    }
  }

  // Step 3: Transform (t1 → t4)
  const customFieldsSorted = sortCustomFields(c1Result.value);
  const escalationPolicies = sortEscalationPolicies(c2Result.value);
  const serviceVerification = buildServiceVerification(serviceData, alertGroupingSettings);
  const readinessChecklist = computeReadinessChecklist(
    customFieldsSorted, escalationPolicies, serviceVerification, params.team_id,
  );

  if (customFieldsSorted.length === 0 && escalationPolicies.length === 0) {
    throw noDataError("Service", `team ${params.team_id}`);
  }

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const checklistRows: Record<string, string>[] = readinessChecklist.map((c) => ({
    "Check": c.label, "Status": c.status, "Detail": c.detail,
  }));

  const shownFields = customFieldsSorted.slice(0, maxResults);
  const fieldRows: Record<string, string>[] = shownFields.map((f) => ({
    "Name": f.display_name,
    "Type": f.data_type,
    "Required": String(f.required),
    "Default Value": f.default_value ?? "",
  }));

  const shownPolicies = escalationPolicies.slice(0, maxResults);
  const policyRows: Record<string, string>[] = shownPolicies.map((p) => ({
    "Name": p.name,
    "Rules": String(p.escalation_rules.length),
    "Teams": p.teams.map((t) => t.name).join(", "),
    "Loops": String(p.num_loops),
  }));

  const contextLine = `Service onboarding readiness for team ${params.team_id} — ${customFieldsSorted.length} custom field(s) defined, ${escalationPolicies.length} escalation policy(ies) available`;
  const sections = [
    contextLine,
    "\n## Readiness Checklist",
    formatCSV(["Check", "Status", "Detail"], checklistRows),
    "\n## Required Service Custom Fields",
    formatCSV(["Name", "Type", "Required", "Default Value"], fieldRows),
    "\n## Available Escalation Policies",
    formatCSV(["Name", "Rules", "Teams", "Loops"], policyRows),
  ];
  if (serviceVerification !== null) {
    sections.push("\n## Service Verification", formatServiceVerification(serviceVerification));
  }

  const content = sections.join("\n");
  const total = customFieldsSorted.length + escalationPolicies.length;
  const shown = shownFields.length + shownPolicies.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const requiredFieldsCount = customFieldsSorted.filter((f) => f.required).length;
  const hints: string[] = [
    "ServiceCustomField entries with required=true must be set at service creation time; omitting them will cause API validation errors.",
    "An EscalationPolicy must be assigned to the service before it goes live to ensure alerts route to on-call responders.",
    "AlertGroupingSetting should be configured post-creation to control incident noise; without it, every alert opens a separate incident.",
  ];
  if (requiredFieldsCount > 0) {
    hints.push(`There are ${requiredFieldsCount} required custom field(s) that must be populated when creating the service.`);
  }
  if (escalationPolicies.length === 0) {
    hints.push(`No escalation policies found for team ${params.team_id}. Create an escalation policy for this team before onboarding the service.`);
  }
  if (serviceVerification !== null && !serviceVerification.alert_grouping_configured) {
    hints.push(`Service ${params.service_id} has no alert grouping setting configured. Use tl_alert_grouping_diagnosis to diagnose and configure grouping to reduce incident noise.`);
  }
  if (serviceVerification !== null && !serviceVerification.escalation_policy_id) {
    hints.push(`Service ${params.service_id} has no escalation policy assigned. Assign one of the available policies listed below before the service goes live.`);
  }

  return { content: trimmed, hints, pagination };
};

void ServiceOnboardingReadinessInput;
