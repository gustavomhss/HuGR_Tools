import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { ProviderOutageDiagnosisInput } from "./schema.js";
import type { ProviderOutageDiagnosisParams } from "./types.js";
import type {
  AiGateway,
  GatewaysResponse,
  LogEntry,
  LogsResponse,
  RoutesResponse,
  ProviderConfigsResponse,
  OutageGroup,
  RouteRow,
  BackupProviderRow,
  RecoveryVerdict,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

void ProviderOutageDiagnosisInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchGateways(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AiGateway[]>> {
  return ctx.provider.get<AiGateway[]>(
    `/accounts/${accountId}/ai-gateway/gateways`,
  );
}

async function fetchErrorLogs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  gatewayId: string,
  outageStart: string,
  outageEnd?: string,
): Promise<CloudflareResponse<LogEntry[]>> {
  const query: Record<string, string> = {
    from: outageStart,
    success: "false",
  };
  if (outageEnd) query.to = outageEnd;
  return ctx.provider.get<LogEntry[]>(
    `/accounts/${accountId}/ai-gateway/gateways/${gatewayId}/logs`,
    query,
  );
}

async function fetchRoutes(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  gatewayId: string,
): Promise<CloudflareResponse<RoutesResponse["result"]>> {
  return ctx.provider.get<RoutesResponse["result"]>(
    `/accounts/${accountId}/ai-gateway/gateways/${gatewayId}/routes`,
  );
}

async function fetchProviderConfigs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  gatewayId: string,
): Promise<CloudflareResponse<ProviderConfigsResponse["result"]>> {
  return ctx.provider.get<ProviderConfigsResponse["result"]>(
    `/accounts/${accountId}/ai-gateway/gateways/${gatewayId}/provider_configs`,
  );
}

async function fetchRecoveryLogs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  gatewayId: string,
  recoveryWindowStart: string,
): Promise<CloudflareResponse<LogEntry[]>> {
  return ctx.provider.get<LogEntry[]>(
    `/accounts/${accountId}/ai-gateway/gateways/${gatewayId}/logs`,
    { from: recoveryWindowStart },
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeOutageTimeline(
  errorLogs: LogEntry[],
  totalLogsInWindow: number,
): { groups: OutageGroup[]; primaryAffectedProvider: string | undefined } {
  if (errorLogs.length === 0) return { groups: [], primaryAffectedProvider: undefined };

  const byProvider = new Map<string, LogEntry[]>();
  for (const log of errorLogs) {
    const bucket = byProvider.get(log.provider) ?? [];
    bucket.push(log);
    byProvider.set(log.provider, bucket);
  }

  const groups: OutageGroup[] = [];
  for (const [provider, logs] of byProvider.entries()) {
    const times = logs.map((l) => l.created_at).sort();
    const firstErrorTime = times[0]!;
    const lastErrorTime = times[times.length - 1]!;
    const errorCount = logs.length;
    const errorRatePct =
      totalLogsInWindow > 0
        ? ((errorCount / totalLogsInWindow) * 100).toFixed(1)
        : "0.0";
    const durationMinutes = Math.round(
      (Date.parse(lastErrorTime) - Date.parse(firstErrorTime)) / 60000,
    );
    groups.push({ provider, first_error_time: firstErrorTime, last_error_time: lastErrorTime, error_count: errorCount, error_rate_pct: errorRatePct, duration_minutes: durationMinutes });
  }

  groups.sort((a, b) => b.error_count - a.error_count);
  const primaryAffectedProvider = groups[0]?.provider;
  return { groups, primaryAffectedProvider };
}

function deriveRouteRows(routesResult: RoutesResponse["result"] | null): RouteRow[] {
  const result = routesResult ?? [];
  return result.map((r) => {
    const modelCount = r.model_configs?.length ?? 0;
    const uniqueProviders = r.model_configs
      ? [...new Set(r.model_configs.map((mc) => mc.provider))].join(", ")
      : "";
    const isFailover = r.enabled === true && modelCount > 1;
    return {
      name: r.name,
      strategy: r.strategy,
      enabled: r.enabled ? "true" : "false",
      model_count: String(modelCount),
      providers_in_route: uniqueProviders,
      is_failover_candidate: isFailover ? "yes" : "no",
      _is_failover_candidate_bool: isFailover,
    };
  });
}

function deriveBackupProviders(
  configsResult: ProviderConfigsResponse["result"] | null,
  primaryAffectedProvider: string | undefined,
): BackupProviderRow[] {
  const result = configsResult ?? [];
  return result
    .filter((pc) => {
      if (!pc.enabled) return false;
      if (
        primaryAffectedProvider &&
        pc.provider.toLowerCase() === primaryAffectedProvider.toLowerCase()
      ) {
        return false;
      }
      return true;
    })
    .map((pc) => ({
      provider: pc.provider,
      config_name: pc.name,
      enabled: pc.enabled ? "true" : "false",
    }));
}

function computeRecoveryVerdict(
  recoveryLogsResult: LogEntry[] | null,
  recoveryResultInfo: { total_count?: number } | undefined,
  primaryGroup: OutageGroup | undefined,
  hasRecoveryWindow: boolean,
): RecoveryVerdict {
  if (!hasRecoveryWindow) {
    return { status: "NOT_CHECKED", reason: "No recovery_window_start provided" };
  }
  if (!recoveryLogsResult) {
    return { status: "NOT_CHECKED", reason: "Recovery logs fetch failed" };
  }
  const recoveryLogs = recoveryLogsResult;
  const recoveryTotal = recoveryResultInfo?.total_count ?? recoveryLogs.length;
  const recoveryErrorCount = recoveryLogs.filter((l) => l.success === false).length;
  const recoveryErrorRatePct =
    recoveryTotal > 0
      ? ((recoveryErrorCount / recoveryTotal) * 100).toFixed(1)
      : "0.0";
  const preErrorRatePct = parseFloat(primaryGroup?.error_rate_pct ?? "100");
  const recoveryRate = parseFloat(recoveryErrorRatePct);

  let status: RecoveryVerdict["status"];
  if (recoveryRate < preErrorRatePct * 0.1) {
    status = "RECOVERED";
  } else if (recoveryRate < preErrorRatePct * 0.5) {
    status = "PARTIAL_RECOVERY";
  } else {
    status = "STILL_DEGRADED";
  }
  return {
    status,
    pre_error_rate_pct: String(preErrorRatePct),
    recovery_error_rate_pct: recoveryErrorRatePct,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const providerOutageDiagnosisHandler = async (
  params: ProviderOutageDiagnosisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  // ── Step 1: Fetch gateways (CRITICAL) ──────────────────────
  const gatewaysResp = await fetchGateways(ctx, params.account_id);

  // t1: Filter gateways
  let gateways = gatewaysResp.result ?? [];
  if (params.gateway_name) {
    gateways = gateways.filter(
      (g) => g.name.toLowerCase() === params.gateway_name!.toLowerCase(),
    );
  }
  if (gateways.length === 0) throw noDataError("AiGateway", "no gateways matched the filter");
  const primaryGateway: AiGateway = gateways[0]!;

  // ── Step 2: Parallel fetch of logs, routes, provider_configs ─
  const [logsResult, routesResult, providerConfigsResult] = await Promise.allSettled([
    fetchErrorLogs(ctx, params.account_id, primaryGateway.id, params.outage_start, params.outage_end),
    fetchRoutes(ctx, params.account_id, primaryGateway.id),
    fetchProviderConfigs(ctx, params.account_id, primaryGateway.id),
  ]);

  const degraded: string[] = [];

  const logsResp = logsResult.status === "fulfilled" ? logsResult.value : null;
  if (logsResult.status === "rejected") degraded.push("Logs");

  const routesResp = routesResult.status === "fulfilled" ? routesResult.value : null;
  if (routesResult.status === "rejected") degraded.push("Routes");

  const configsResp = providerConfigsResult.status === "fulfilled" ? providerConfigsResult.value : null;
  if (providerConfigsResult.status === "rejected") degraded.push("ProviderConfigs");

  if (!logsResp) throw noDataError("AiGateway logs", "error logs fetch failed");

  // ── Step 2 cont.: Optionally fetch recovery logs (c5) ───────
  let recoveryLogsResult: LogEntry[] | null = null;
  let recoveryResultInfo: { total_count?: number } | undefined;
  if (params.recovery_window_start) {
    const recovResult = await Promise.allSettled([
      fetchRecoveryLogs(ctx, params.account_id, primaryGateway.id, params.recovery_window_start),
    ]);
    if (recovResult[0]!.status === "fulfilled") {
      recoveryLogsResult = recovResult[0]!.value.result ?? [];
      recoveryResultInfo = recovResult[0]!.value.result_info ?? undefined;
    }
  }

  // ── Step 3: Transformations ─────────────────────────────────

  // t2: Filter error logs by provider
  let errorLogs: LogEntry[] = logsResp.result ?? [];
  if (params.provider_name) {
    errorLogs = errorLogs.filter(
      (l) => l.provider.toLowerCase() === params.provider_name!.toLowerCase(),
    );
  }
  errorLogs.sort((a, b) => a.created_at.localeCompare(b.created_at));
  const totalLogsInWindow: number =
    logsResp.result_info?.total_count ?? errorLogs.length;

  // t3: Aggregate into outage timeline
  const { groups, primaryAffectedProvider } = computeOutageTimeline(
    errorLogs,
    totalLogsInWindow,
  );

  // t4: Derive route rows
  const routeRows: RouteRow[] = deriveRouteRows(routesResp?.result ?? null);

  // t5: Derive backup providers
  const backupProviders: BackupProviderRow[] = deriveBackupProviders(
    configsResp?.result ?? null,
    primaryAffectedProvider,
  );

  // t6: Compute recovery verdict
  const recoveryVerdict: RecoveryVerdict = computeRecoveryVerdict(
    recoveryLogsResult,
    recoveryResultInfo,
    groups[0],
    !!params.recovery_window_start,
  );

  // ── Step 4: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const sections: string[] = [];

  // Section 1: Outage Summary (KV_PAIRS)
  const outageEnd = params.outage_end ?? "N/A";
  const summaryLines = [
    `Gateway: ${primaryGateway.name} (${primaryGateway.id})`,
    `Outage Window: ${params.outage_start} → ${outageEnd}`,
    `Total Error Logs in Window: ${totalLogsInWindow}`,
    `Primary Affected Provider: ${primaryAffectedProvider ?? "none"}`,
    `Providers Affected: ${groups.length}`,
    `Recovery Status: ${recoveryVerdict.status}`,
  ];
  sections.push(`## Outage Summary\n${summaryLines.join("\n")}`);

  // Section 2: Error Timeline by Provider (TABLE)
  const timelineHeaders = ["Provider", "First Error", "Last Error", "Error Count", "Error Rate %", "Duration (min)"];
  if (groups.length > 0) {
    const maxTimelineRows = getMaxResults("concise");
    const shownGroups = groups.slice(0, maxTimelineRows);
    const timelineRows: Record<string, string>[] = shownGroups.map((g) => ({
      "Provider": g.provider,
      "First Error": g.first_error_time,
      "Last Error": g.last_error_time,
      "Error Count": String(g.error_count),
      "Error Rate %": g.error_rate_pct,
      "Duration (min)": String(g.duration_minutes),
    }));
    const timelineCsv = formatCSV(timelineHeaders, timelineRows);
    sections.push(`## Error Timeline by Provider\n${timelineCsv}`);
  } else {
    sections.push(`## Error Timeline by Provider\nNo error logs found in the specified time window.`);
  }

  // Section 3: Dynamic Routes — Failover Options (TABLE)
  const routeHeaders = ["Route Name", "Strategy", "Enabled", "Models (#)", "Providers in Route", "Failover Candidate"];
  if (routeRows.length > 0) {
    const maxRouteRows = getMaxResults("concise");
    const shownRoutes = routeRows.slice(0, maxRouteRows);
    const routeCsvRows: Record<string, string>[] = shownRoutes.map((r) => ({
      "Route Name": r.name,
      "Strategy": r.strategy,
      "Enabled": r.enabled,
      "Models (#)": r.model_count,
      "Providers in Route": r.providers_in_route,
      "Failover Candidate": r.is_failover_candidate,
    }));
    const routeCsv = formatCSV(routeHeaders, routeCsvRows);
    sections.push(`## Dynamic Routes — Failover Options\n${routeCsv}`);
  } else {
    sections.push(`## Dynamic Routes — Failover Options\nNo route data available.`);
  }

  // Section 4: Available Backup Providers (TABLE)
  const backupHeaders = ["Provider", "Config Name", "Enabled"];
  if (backupProviders.length > 0) {
    const maxBackupRows = getMaxResults("concise");
    const shownBackup = backupProviders.slice(0, maxBackupRows);
    const backupCsvRows: Record<string, string>[] = shownBackup.map((bp) => ({
      "Provider": bp.provider,
      "Config Name": bp.config_name,
      "Enabled": bp.enabled,
    }));
    const backupCsv = formatCSV(backupHeaders, backupCsvRows);
    sections.push(`## Available Backup Providers\n${backupCsv}`);
  } else {
    sections.push(`## Available Backup Providers\nNo enabled backup provider configs found.`);
  }

  // Section 5: Recovery Verification (KV_PAIRS)
  const recoveryLines = [`Status: ${recoveryVerdict.status}`];
  if (recoveryVerdict.reason) recoveryLines.push(`Reason: ${recoveryVerdict.reason}`);
  if (recoveryVerdict.pre_error_rate_pct !== undefined)
    recoveryLines.push(`Pre-Recovery Error Rate: ${recoveryVerdict.pre_error_rate_pct}%`);
  if (recoveryVerdict.recovery_error_rate_pct !== undefined)
    recoveryLines.push(`Post-Recovery Error Rate: ${recoveryVerdict.recovery_error_rate_pct}%`);
  sections.push(`## Recovery Verification\n${recoveryLines.join("\n")}`);

  const contextLine = `Outage diagnosis for gateway '${primaryGateway.name}' | outage window: ${params.outage_start} → ${outageEnd} | ${totalLogsInWindow} error logs | primary affected provider: ${primaryAffectedProvider ?? "none"}`;
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const total = groups.length + routeRows.length + backupProviders.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  // ── Step 5: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "AI Gateway logs are filterable by success=false to isolate error traffic; total_count in result_info reflects the full population regardless of page size",
    "Dynamic route model_configs array defines which providers/models are available in a route — a single-model route has no failover capability",
    "provider_configs.enabled=false means the provider is configured but excluded from active routing; only enabled configs are viable for immediate failover",
    "Route strategies include fallback (try next on failure), round_robin (distribute load), and least_latency (route to fastest) — failover requires a multi-model route with fallback or round_robin strategy",
    "Cannot activate failover routing — route updates are write operations not available in this read-only toolkit; use these results to guide manual route reconfiguration",
  ];

  if (errorLogs.length === 0) {
    hints.push(
      "No error logs found in the specified time window — the outage may have occurred outside the provided timeframe, the gateway_name filter may have excluded the affected instance, or the provider has already recovered before the window start",
    );
  }
  if (backupProviders.length === 0) {
    hints.push(
      "No enabled backup provider configs found — manual provider configuration is required before failover routing can be activated",
    );
  }
  if (routeRows.filter((r) => r._is_failover_candidate_bool).length === 0) {
    hints.push(
      "No multi-model routes found with failover capability — all active routes have a single model config and cannot automatically redirect traffic to a backup provider",
    );
  }
  if (recoveryVerdict.status === "STILL_DEGRADED") {
    hints.push(
      "Error rate remains elevated post-recovery-window — escalate investigation or verify that the route configuration change has propagated to all gateway instances",
    );
  }
  if (recoveryVerdict.status === "PARTIAL_RECOVERY") {
    hints.push(
      "Error rate has decreased but not fully recovered — monitor logs over the next 5-10 minutes or inspect whether the failover route is handling all traffic",
    );
  }
  if (gateways.length > 1 && !params.gateway_name) {
    hints.push(
      `${gateways.length} gateway instances found — diagnosis is scoped to the first instance. Provide gateway_name to target a specific instance`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
