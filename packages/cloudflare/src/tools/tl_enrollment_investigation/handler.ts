import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { EnrollmentInvestigationInput } from "./schema.js";
import type {
  EnrollmentInvestigationParams,
  DeviceRegistration,
  AuditLogEntry,
  DevicePolicy,
  RegistrationWithAudit,
  ClassifiedRegistration,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Internal response types ──────────────────────────────────────

type RegistrationDetailResult = DeviceRegistration & { type?: string; auth_method?: string };

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchRegistrations(
  ctx: ToolContext<CloudflareClient>,
  params: EnrollmentInvestigationParams,
): Promise<CloudflareResponse<DeviceRegistration[]>> {
  const queryParams: Record<string, string> = {};
  if (params.enrollment_since) queryParams.since = params.enrollment_since;
  if (params.enrollment_until) queryParams.before = params.enrollment_until;
  return ctx.provider.get<DeviceRegistration[]>(
    `/accounts/${params.account_id}/devices/registrations`,
    queryParams,
  );
}

async function fetchRegistrationDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  registrationId: string,
): Promise<CloudflareResponse<RegistrationDetailResult>> {
  return ctx.provider.get<RegistrationDetailResult>(
    `/accounts/${accountId}/devices/registrations/${registrationId}`,
  );
}

async function fetchPolicies(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DevicePolicy[]>> {
  return ctx.provider.get<DevicePolicy[]>(`/accounts/${accountId}/devices/policies`);
}

async function fetchAuditLogs(
  ctx: ToolContext<CloudflareClient>,
  params: EnrollmentInvestigationParams,
): Promise<CloudflareResponse<AuditLogEntry[]>> {
  const queryParams: Record<string, string> = {};
  if (params.enrollment_since) queryParams.since = params.enrollment_since;
  if (params.enrollment_until) queryParams.before = params.enrollment_until;
  if (params.source_ip) queryParams["actor.ip"] = params.source_ip;
  return ctx.provider.get<AuditLogEntry[]>(
    `/accounts/${params.account_id}/audit_logs`,
    queryParams,
  );
}

// ─── Transformation helpers ───────────────────────────────────────

function filterRegistrations(
  registrations: DeviceRegistration[],
  params: EnrollmentInvestigationParams,
): DeviceRegistration[] {
  let result = [...registrations];
  if (params.source_ip) {
    result = result.filter((r) => r.ip?.startsWith(params.source_ip!));
  }
  if (params.enrollment_since) {
    const since = new Date(params.enrollment_since);
    result = result.filter((r) => new Date(r.created_at) >= since);
  }
  if (params.enrollment_until) {
    const until = new Date(params.enrollment_until);
    result = result.filter((r) => new Date(r.created_at) <= until);
  }
  return result;
}

function enrichRegistrations(
  filtered: DeviceRegistration[],
  detail: RegistrationDetailResult | null,
): DeviceRegistration[] {
  if (!detail) return filtered;
  return filtered.map((r) => {
    if (r.id === detail.id) {
      return Object.assign({}, r, {
        auth_method: detail.auth_method ?? null,
        type: detail.type ?? null,
        key: detail.key ?? r.key,
      });
    }
    return r;
  });
}

function filterActivePolicies(policies: DevicePolicy[]): DevicePolicy[] {
  return policies
    .filter((p) => p.enabled === true)
    .sort((a, b) => a.precedence - b.precedence);
}

function filterEnrollmentLogs(auditLogs: AuditLogEntry[]): AuditLogEntry[] {
  return auditLogs
    .filter(
      (log) =>
        log.action.type.toLowerCase().includes("enroll") ||
        log.action.type.toLowerCase().includes("registration") ||
        log.resource.type.toLowerCase().includes("device_registration") ||
        log.resource.type.toLowerCase().includes("registration"),
    )
    .sort((a, b) => new Date(b.when).getTime() - new Date(a.when).getTime());
}

function joinRegistrationsWithAudit(
  enriched: DeviceRegistration[],
  enrollmentLogs: AuditLogEntry[],
): RegistrationWithAudit[] {
  return enriched.map((r) => ({
    ...r,
    audit_trail: enrollmentLogs.filter(
      (log) => log.actor.ip === r.ip || log.actor.email === r.user.email,
    ),
  }));
}

function computeClassification(
  reg: RegistrationWithAudit,
): "SUSPICIOUS" | "REQUIRES_REVIEW" | "LEGITIMATE" {
  if (reg.revoked_at !== null || reg.audit_trail.length === 0) return "SUSPICIOUS";
  if (
    reg.audit_trail.some(
      (log) => log.actor.type === "service_token" || log.actor.type === "api_key",
    )
  ) {
    return "REQUIRES_REVIEW";
  }
  return "LEGITIMATE";
}

function classifyRegistrations(
  withAudit: RegistrationWithAudit[],
  hasActivePolicy: boolean,
): ClassifiedRegistration[] {
  return withAudit.map((r) => ({
    ...r,
    classification: computeClassification(r),
    has_active_policy: hasActivePolicy,
  }));
}

// ─── Format helpers ───────────────────────────────────────────────

function buildSummarySection(
  totalCount: number,
  suspiciousCount: number,
  requiresReviewCount: number,
  legitimateCount: number,
): string {
  return [
    "## Enrollment Investigation Summary",
    `Total Registrations: ${totalCount}`,
    `Suspicious: ${suspiciousCount}`,
    `Requires Review: ${requiresReviewCount}`,
    `Legitimate: ${legitimateCount}`,
  ].join("\n");
}

function buildRegistrationTable(classified: ClassifiedRegistration[]): string {
  const headers = [
    "Registration ID", "Device Name", "User Email", "IP",
    "Auth Method", "OS", "Model", "Created At", "Revoked At", "Classification",
  ];
  const rows: Record<string, string>[] = classified.map((r) => ({
    "Registration ID": r.id,
    "Device Name": r.name,
    "User Email": r.user.email,
    "IP": r.ip,
    "Auth Method": r.auth_method ?? "N/A",
    "OS": r.os,
    "Model": r.model,
    "Created At": r.created_at,
    "Revoked At": r.revoked_at ?? "N/A",
    "Classification": r.classification,
  }));
  return `## Registration Details\n${formatCSV(headers, rows)}`;
}

function buildPolicyTable(policies: DevicePolicy[]): string {
  const headers = [
    "Policy Name", "Match", "Enabled", "Service Mode", "Allowed to Leave", "Precedence",
  ];
  const rows: Record<string, string>[] = policies.map((p) => ({
    "Policy Name": p.name,
    "Match": p.match,
    "Enabled": String(p.enabled),
    "Service Mode": p.service_mode_v2?.mode ?? "N/A",
    "Allowed to Leave": String(p.allowed_to_leave),
    "Precedence": String(p.precedence),
  }));
  return `## Device Policies in Scope\n${formatCSV(headers, rows)}`;
}

function buildAuditLogTable(logs: AuditLogEntry[]): string {
  const headers = [
    "When", "Actor Email", "Actor IP", "Actor Type", "Action Type", "Resource ID", "Result",
  ];
  const rows: Record<string, string>[] = logs.map((log) => ({
    "When": log.when,
    "Actor Email": log.actor.email,
    "Actor IP": log.actor.ip,
    "Actor Type": log.actor.type,
    "Action Type": log.action.type,
    "Resource ID": log.resource.id,
    "Result": log.action.result,
  }));
  return `## Enrollment Audit Trail\n${formatCSV(headers, rows)}`;
}

function buildContextLine(
  totalCount: number,
  suspiciousCount: number,
  requiresReviewCount: number,
  params: EnrollmentInvestigationParams,
): string {
  const from = params.enrollment_since ?? "beginning";
  const until = params.enrollment_until ?? "now";
  return (
    `Showing ${totalCount} registrations (${suspiciousCount} suspicious, ` +
    `${requiresReviewCount} requires review) for account ${params.account_id} ` +
    `from ${from} to ${until}`
  );
}

function buildHints(
  suspiciousCount: number,
  requiresReviewCount: number,
  activePolicies: DevicePolicy[],
  enrollmentAuditLogs: AuditLogEntry[],
  degraded: string[],
  accountId: string,
): string[] {
  const hints: string[] = [
    "Classification values: LEGITIMATE=all audit entries have actor.type 'user'; REQUIRES_REVIEW=audit entries include service_token or api_key actor; SUSPICIOUS=no audit trail or registration is revoked",
    "Device registration active field: true=device actively enrolled and connected, false=enrollment inactive",
    "Override codes allow devices to temporarily bypass WARP enforcement — override code usage during enrollment is a high-severity suspicious signal",
    "Device policy match field uses Cloudflare Gateway policy expression language (e.g. identity.groups.name) to determine which devices are in scope",
    "Enrollment classification as LEGITIMATE does not guarantee authorization — cross-reference with HR location data is required for full validation (external dependency)",
  ];
  if (suspiciousCount > 0) {
    hints.push(
      `${suspiciousCount} registrations classified SUSPICIOUS — immediate revocation recommended ` +
      `using the revoke-registrations API endpoint POST /accounts/${accountId}/devices/registrations/revoke`,
    );
  }
  if (requiresReviewCount > 0) {
    hints.push(
      `${requiresReviewCount} registrations enrolled via service_token or api_key actor — ` +
      `validate these are authorized automation accounts before clearing them`,
    );
  }
  if (activePolicies.length === 0) {
    hints.push(
      "No active device policies found — enrolled devices may have unrestricted network access until policies are configured",
    );
  }
  if (enrollmentAuditLogs.length === 0) {
    hints.push(
      "No enrollment audit log entries found in the specified window — audit log retention period may not cover the enrollment timestamps; try widening the enrollment_since range",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

void EnrollmentInvestigationInput;

export const enrollmentInvestigationHandler = async (
  params: EnrollmentInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch data — c1 is CRITICAL, awaited directly
  const registrationsResp = await fetchRegistrations(ctx, params).catch(() => {
    throw noDataError("Device", `account ${params.account_id}`);
  });
  const registrations = registrationsResp?.result ?? [];

  const targetId = params.registration_id ?? registrations[0]?.id ?? null;
  const [r2, r3, r4] = await Promise.allSettled([
    targetId
      ? fetchRegistrationDetail(ctx, params.account_id, targetId)
      : Promise.resolve(null as CloudflareResponse<RegistrationDetailResult> | null),
    fetchPolicies(ctx, params.account_id),
    fetchAuditLogs(ctx, params),
  ]);

  const detail = r2.status === "fulfilled" && r2.value ? (r2.value.result ?? null) : null;
  const rawPolicies = r3.status === "fulfilled" ? r3.value?.result ?? [] : [];
  const rawAuditLogs = r4.status === "fulfilled" ? r4.value?.result ?? [] : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("DevicePolicy");
  if (r4.status === "rejected") degraded.push("AuditLog");

  // Step 2: Transform (t1 -> t6)
  const filtered = filterRegistrations(registrations, params);
  const enriched = enrichRegistrations(filtered, detail);
  const activePolicies = filterActivePolicies(rawPolicies);
  const enrollmentAuditLogs = filterEnrollmentLogs(rawAuditLogs);
  const withAudit = joinRegistrationsWithAudit(enriched, enrollmentAuditLogs);
  const classified = classifyRegistrations(withAudit, activePolicies.length > 0);

  const totalCount = classified.length;
  const suspiciousCount = classified.filter((r) => r.classification === "SUSPICIOUS").length;
  const requiresReviewCount = classified.filter((r) => r.classification === "REQUIRES_REVIEW").length;
  const legitimateCount = classified.filter((r) => r.classification === "LEGITIMATE").length;

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownRegistrations = classified.slice(0, maxResults);

  const summarySection = buildSummarySection(totalCount, suspiciousCount, requiresReviewCount, legitimateCount);
  const regTable = buildRegistrationTable(shownRegistrations);
  const policyTable = buildPolicyTable(activePolicies);
  const auditTable = buildAuditLogTable(enrollmentAuditLogs);
  const contextLine = buildContextLine(totalCount, suspiciousCount, requiresReviewCount, params);
  const content = [contextLine, summarySection, regTable, policyTable, auditTable].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalCount, shownRegistrations.length, 0,
  );

  // Step 4: Hints
  const hints = buildHints(
    suspiciousCount, requiresReviewCount, activePolicies, enrollmentAuditLogs, degraded, params.account_id,
  );

  return { content: trimmed, hints, pagination };
};
