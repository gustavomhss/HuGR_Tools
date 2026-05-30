import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  TenantHostnameReadinessParams,
  ZoneResponse,
  CustomHostnamesResponse,
  FallbackOriginResponse,
  CustomHostnameDetailResponse,
  ZonePlanInfo,
  ConflictInfo,
  FallbackOriginInfo,
  SslValidationInfo,
  SslValidationRow,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<ZoneResponse> {
  return (await ctx.provider.get<unknown>(
    `/zones/${zoneId}`, {},
  )) as unknown as ZoneResponse;
}

async function fetchCustomHostnames(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  hostname: string,
): Promise<CustomHostnamesResponse> {
  const query: Record<string, string> = { hostname };
  return (await ctx.provider.get<unknown>(
    `/zones/${zoneId}/custom_hostnames`,
    query,
  )) as unknown as CustomHostnamesResponse;
}

async function fetchFallbackOrigin(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<FallbackOriginResponse> {
  return (await ctx.provider.get<unknown>(
    `/zones/${zoneId}/custom_hostnames/fallback_origin`,
    {},
  )) as unknown as FallbackOriginResponse;
}

async function fetchCustomHostnameDetail(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  id: string,
): Promise<CustomHostnameDetailResponse> {
  return (await ctx.provider.get<unknown>(
    `/zones/${zoneId}/custom_hostnames/${id}`,
    {},
  )) as unknown as CustomHostnameDetailResponse;
}

// ─── Transform helpers ───────────────────────────────────────────

function extractZonePlan(response: ZoneResponse): ZonePlanInfo {
  const r = response.result;
  const planName = r.plan?.name ?? "";
  const planLegacyId = r.plan?.legacy_id ?? "";
  const planSupportsCustomHostnames =
    planLegacyId === "enterprise" ||
    planName.toLowerCase().includes("enterprise") ||
    planName.toLowerCase().includes("business");
  return {
    zoneId: r.id,
    zoneName: r.name,
    zoneStatus: r.status,
    planName,
    planLegacyId,
    planSupportsCustomHostnames,
  };
}

function extractConflictInfo(response: CustomHostnamesResponse, hostname: string): ConflictInfo {
  const filtered = (response.result ?? []).filter(
    (item) => item.hostname.toLowerCase() === hostname.toLowerCase(),
  );
  const conflictDetected = filtered.length > 0;
  if (!conflictDetected) {
    return { conflictDetected: false, existingHostnameId: null, existingHostnameStatus: null, existingSslStatus: null };
  }
  const first = filtered[0]!;
  return {
    conflictDetected: true,
    existingHostnameId: first.id,
    existingHostnameStatus: first.status,
    existingSslStatus: first.ssl?.status ?? null,
  };
}

function extractFallbackInfo(response: FallbackOriginResponse | null): FallbackOriginInfo {
  if (!response || !response.result) {
    return { fallbackOriginConfigured: false, fallbackOrigin: null, fallbackOriginStatus: null };
  }
  const r = response.result;
  const fallbackOriginConfigured = r.origin != null && r.status !== "error";
  return {
    fallbackOriginConfigured,
    fallbackOrigin: r.origin ?? null,
    fallbackOriginStatus: r.status ?? null,
  };
}

function extractSslValidationInfo(response: CustomHostnameDetailResponse | null): SslValidationInfo | null {
  if (!response || !response.result) return null;
  const r = response.result;
  return {
    sslStatus: r.ssl?.status ?? "",
    sslMethod: r.ssl?.method ?? "",
    validationRecords: r.ssl?.validation_records ?? [],
    ownershipVerification: r.ownership_verification ?? null,
  };
}

function deriveOverallReadiness(
  zone: ZonePlanInfo,
  conflict: ConflictInfo,
  fallback: FallbackOriginInfo,
): "READY" | "NOT_READY" {
  if (zone.planSupportsCustomHostnames && fallback.fallbackOriginConfigured && !conflict.conflictDetected) {
    return "READY";
  }
  return "NOT_READY";
}

function buildSslValidationRows(info: SslValidationInfo): SslValidationRow[] {
  return info.validationRecords.map((rec) => {
    if (info.sslMethod === "cname" && rec.cname) {
      return { record_type: "CNAME", name: rec.cname, value: rec.cname_target, status: rec.status };
    }
    return { record_type: "TXT", name: rec.txt_name, value: rec.txt_value, status: rec.status };
  });
}

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `### ${title}\n${lines}`;
}

function buildContent(
  params: TenantHostnameReadinessParams,
  zone: ZonePlanInfo,
  conflict: ConflictInfo,
  fallback: FallbackOriginInfo,
  sslRows: SslValidationRow[],
  overallReadiness: "READY" | "NOT_READY",
): string {
  const summarySection = buildKvSection("Readiness Summary", {
    "Overall Readiness": overallReadiness,
    Hostname: params.hostname,
    Zone: `${zone.zoneId} (${zone.zoneName})`,
  });

  const zonePlanSection = buildKvSection("Zone Plan Support", {
    "Zone ID": zone.zoneId,
    "Zone Name": zone.zoneName,
    "Zone Status": zone.zoneStatus,
    "Plan Name": zone.planName,
    "Plan Legacy ID": zone.planLegacyId,
    "Supports Custom Hostnames": zone.planSupportsCustomHostnames ? "Yes" : "No",
  });

  const conflictSection = buildKvSection("Hostname Conflict Check", {
    "Conflict Detected": conflict.conflictDetected ? "Yes" : "No",
    "Existing Hostname ID": conflict.existingHostnameId ?? "N/A",
    "Existing Hostname Status": conflict.existingHostnameStatus ?? "N/A",
    "Existing SSL Status": conflict.existingSslStatus ?? "N/A",
  });

  const fallbackSection = buildKvSection("Fallback Origin Configuration", {
    "Fallback Origin Configured": fallback.fallbackOriginConfigured ? "Yes" : "No",
    "Fallback Origin": fallback.fallbackOrigin ?? "Not configured",
    "Fallback Origin Status": fallback.fallbackOriginStatus ?? "N/A",
  });

  const parts = [summarySection, zonePlanSection, conflictSection, fallbackSection];

  if (sslRows.length > 0) {
    const headers = ["Record Type", "Name", "Value", "Status"];
    const csvRows: Record<string, string>[] = sslRows.map((r) => ({
      "Record Type": r.record_type,
      "Name": r.name,
      "Value": r.value,
      "Status": r.status,
    }));
    parts.push(`### SSL Validation Records\n${formatCSV(headers, csvRows)}`);
  }

  return parts.join("\n\n");
}

function buildHints(
  zone: ZonePlanInfo,
  conflict: ConflictInfo,
  fallback: FallbackOriginInfo,
  ssl: SslValidationInfo | null,
  params: TenantHostnameReadinessParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Custom hostname SSL provisioning (SSL for SaaS) requires an Enterprise or Business zone plan.",
    "A fallback origin must be configured on the zone before any custom hostname SSL certificates can be issued.",
    "SSL status values: pending_initialization, pending_validation, active, pending_issuance, pending_deployment, deleted, error.",
    "Custom hostname status values: active, pending, deleted, blocked, moved.",
  ];

  if (!fallback.fallbackOriginConfigured) {
    hints.push(
      `Fallback origin is not configured on this zone — custom hostname provisioning will fail until a fallback origin is set via PUT /zones/${params.zone_id}/custom_hostnames/fallback_origin.`,
    );
  }

  if (conflict.conflictDetected) {
    hints.push(
      `Hostname ${params.hostname} already exists in this zone (ID: ${conflict.existingHostnameId}, status: ${conflict.existingHostnameStatus}) — creating it again will result in a conflict error.`,
    );
  }

  if (!zone.planSupportsCustomHostnames) {
    hints.push(
      `Zone plan '${zone.planName}' does not include SSL for SaaS support — upgrade to Enterprise or enable the Custom Hostnames add-on before provisioning tenant hostnames.`,
    );
  }

  if (ssl?.sslStatus === "pending_validation") {
    hints.push(
      "SSL certificate is pending DNS validation — add the CNAME or TXT validation records listed in SSL Validation Records to the tenant's authoritative DNS resolver.",
    );
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const tenantHostnameReadinessHandler = async (
  rawParams: TenantHostnameReadinessParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TenantHostnameReadinessParams;

  // ── Step 1: Fetch zone first (CRITICAL — c2/c3 must not run if this fails)
  const zoneResponse = await fetchZone(ctx, params.zone_id);
  if (!zoneResponse.result) throw noDataError("Zone", params.zone_id);

  // ── Step 2: Fetch c2 + c3 in parallel
  const [customHostnamesResult, fallbackResult] = await Promise.allSettled([
    fetchCustomHostnames(ctx, params.zone_id, params.hostname),
    fetchFallbackOrigin(ctx, params.zone_id),
  ]);

  if (customHostnamesResult.status === "rejected") throw customHostnamesResult.reason as Error;

  const customHostnamesResponse = customHostnamesResult.value;
  const fallbackResponse = fallbackResult.status === "fulfilled" ? fallbackResult.value : null;
  const degraded: string[] = [];
  if (fallbackResult.status === "rejected") degraded.push("FallbackOrigin");

  // ── Step 3: Transform t1, t2, t3
  const zonePlanInfo = extractZonePlan(zoneResponse);
  const conflictInfo = extractConflictInfo(customHostnamesResponse, params.hostname);
  const fallbackOriginInfo = extractFallbackInfo(fallbackResponse);

  // ── Step 4: Conditionally fetch c4 (t4 — only if conflict detected)
  let sslValidationInfo: SslValidationInfo | null = null;
  if (conflictInfo.conflictDetected && conflictInfo.existingHostnameId) {
    try {
      const detailResponse = await fetchCustomHostnameDetail(ctx, params.zone_id, conflictInfo.existingHostnameId);
      sslValidationInfo = extractSslValidationInfo(detailResponse);
    } catch {
      degraded.push("CustomHostnameDetail");
    }
  }

  // ── Step 5: t5 — merge and derive overall readiness
  const overallReadiness = deriveOverallReadiness(zonePlanInfo, conflictInfo, fallbackOriginInfo);

  // ── Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const allSslRows = sslValidationInfo ? buildSslValidationRows(sslValidationInfo) : [];
  const maxSslRows = getMaxResults("concise");
  const shownSslRows = allSslRows.slice(0, maxSslRows);

  const contextLine = `Hostname readiness check for ${params.hostname} in zone ${params.zone_id} — overall status: ${overallReadiness}`;
  const sections = buildContent(params, zonePlanInfo, conflictInfo, fallbackOriginInfo, shownSslRows, overallReadiness);
  const rawContent = `${contextLine}\n\n${sections}`;

  const { content, pagination } = enforceTokenBudget(
    rawContent, budget, allSslRows.length, shownSslRows.length, 0);

  // ── Step 7: Hints
  const hints = buildHints(zonePlanInfo, conflictInfo, fallbackOriginInfo, sslValidationInfo, params, degraded);

  return { content, hints, pagination };
};
