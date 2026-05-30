import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { GatewayOperationsAuditInput } from "./schema.js";
import type {
  GatewayOperationsAuditParams,
  CostGroup,
  EvaluationWithRate,
  BillingSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Internal API response types ────────────────────────────────

interface GatewayRecord {
  id: string;
  name: string;
  slug: string;
  collect_logs: boolean;
  cache_ttl?: number;
  rate_limiting_interval?: number;
  rate_limiting_limit?: number;
  created_on: string;
  modified_on?: string;
}

interface LogEntry {
  id: string;
  model: string;
  provider: string;
  model_type: string;
  tokens_in: number;
  tokens_out: number;
  cost: number;
  duration: number;
  status_code: number;
  success: boolean;
  cached: boolean;
  created_at: string;
  request_type: string;
}

interface EvaluationEntry {
  id: string;
  name: string;
  status: string;
  total_logs: number;
  passed_logs: number;
  failed_logs: number;
  created_at: string;
  dataset_id: string;
}

interface BillingComponent {
  name: string;
  quantity: number;
  unit: string;
  cost: number;
}

interface BillingResult {
  period: { start: string; end: string };
  requests: number;
  bytes: number;
  components: BillingComponent[];
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchGateways(
  ctx: ToolContext<CloudflareClient>,
  params: GatewayOperationsAuditParams,
): Promise<GatewayRecord[]> {
  const resp = await ctx.provider.get<GatewayRecord[]>(
    `/accounts/${params.account_id}/ai-gateway/gateways`,
  );
  return resp.result ?? [];
}

async function fetchGatewayDetail(
  ctx: ToolContext<CloudflareClient>,
  params: GatewayOperationsAuditParams,
  targetId: string,
): Promise<GatewayRecord> {
  const resp = await ctx.provider.get<GatewayRecord>(
    `/accounts/${params.account_id}/ai-gateway/gateways/${targetId}`,
  );
  return resp.result;
}

async function fetchLogs(
  ctx: ToolContext<CloudflareClient>,
  params: GatewayOperationsAuditParams,
  targetId: string,
): Promise<LogEntry[]> {
  const query: Record<string, string> = {
    limit: String(params.log_limit),
  };
  if (params.from) query.from = params.from;
  if (params.to) query.to = params.to;
  const resp = await ctx.provider.get<LogEntry[]>(
    `/accounts/${params.account_id}/ai-gateway/gateways/${targetId}/logs`,
    query,
  );
  return resp.result ?? [];
}

async function fetchEvaluations(
  ctx: ToolContext<CloudflareClient>,
  params: GatewayOperationsAuditParams,
  targetId: string,
): Promise<EvaluationEntry[]> {
  const resp = await ctx.provider.get<EvaluationEntry[]>(
    `/accounts/${params.account_id}/ai-gateway/gateways/${targetId}/evaluations`,
  );
  return resp.result ?? [];
}

async function fetchBilling(
  ctx: ToolContext<CloudflareClient>,
  params: GatewayOperationsAuditParams,
): Promise<BillingResult | null> {
  const query: Record<string, string> = {};
  if (params.from) query.from = params.from;
  if (params.to) query.to = params.to;
  const resp = await ctx.provider.get<BillingResult | null>(
    `/accounts/${params.account_id}/billing/usage/paygo`,
    query,
  );
  return resp.result;
}

// ─── Aggregation helpers ─────────────────────────────────────────

function aggregateCostGroups(logs: LogEntry[]): CostGroup[] {
  const groups = new Map<string, CostGroup>();
  for (const log of logs) {
    const key = `${log.provider}|${log.model}`;
    const existing = groups.get(key);
    if (existing) {
      existing.requestCount += 1;
      existing.sumTokensIn += log.tokens_in;
      existing.sumTokensOut += log.tokens_out;
      existing.totalCost += log.cost;
    } else {
      groups.set(key, {
        provider: log.provider,
        model: log.model,
        requestCount: 1,
        sumTokensIn: log.tokens_in,
        sumTokensOut: log.tokens_out,
        totalCost: log.cost,
      });
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.totalCost - a.totalCost);
}

function computeEvaluationWithRates(evaluations: EvaluationEntry[]): EvaluationWithRate[] {
  return evaluations
    .map((e) => ({
      id: e.id,
      name: e.name,
      status: e.status,
      total_logs: e.total_logs,
      passed_logs: e.passed_logs,
      failed_logs: e.failed_logs,
      pass_rate: e.total_logs > 0 ? e.passed_logs / e.total_logs : 0,
      created_at: e.created_at,
      dataset_id: e.dataset_id,
    }))
    .sort((a, b) => a.pass_rate - b.pass_rate);
}

function buildBillingSummary(raw: BillingResult | null): BillingSummary | null {
  if (!raw) return null;
  return {
    period_start: raw.period.start,
    period_end: raw.period.end,
    total_requests: raw.requests,
    total_bytes: raw.bytes,
    components: raw.components ?? [],
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatGatewaySection(gateway: GatewayRecord): string {
  const headers = ["Gateway ID", "Name", "Slug", "Collect Logs", "Cache TTL (s)", "Rate Limit", "Created On"];
  const row: Record<string, string> = {
    "Gateway ID": gateway.id,
    "Name": gateway.name,
    "Slug": gateway.slug,
    "Collect Logs": String(gateway.collect_logs),
    "Cache TTL (s)": String(gateway.cache_ttl ?? 0),
    "Rate Limit": String(gateway.rate_limiting_limit ?? 0),
    "Created On": gateway.created_on,
  };
  const csv = formatCSV(headers, [row]);
  return `## Gateway Overview\n\n${csv}`;
}

function formatCostSection(costGroups: CostGroup[]): string {
  if (costGroups.length === 0) {
    return "## Cost Analysis by Provider / Model\n\n(No log entries for this period)";
  }
  const maxResults = getMaxResults("concise");
  const shown = costGroups.slice(0, maxResults);
  const headers = ["Provider", "Model", "Requests", "Tokens In", "Tokens Out", "Total Cost (USD)"];
  const rows: Record<string, string>[] = shown.map((g) => ({
    "Provider": g.provider,
    "Model": g.model,
    "Requests": String(g.requestCount),
    "Tokens In": String(g.sumTokensIn),
    "Tokens Out": String(g.sumTokensOut),
    "Total Cost (USD)": g.totalCost.toFixed(6),
  }));
  const csv = formatCSV(headers, rows);
  return `## Cost Analysis by Provider / Model\n\n${csv}`;
}

function formatQualitySection(evaluations: EvaluationWithRate[]): string {
  if (evaluations.length === 0) {
    return "## Evaluation Quality Scores\n\n(No evaluation data for this gateway)";
  }
  const maxResults = getMaxResults("concise");
  const shown = evaluations.slice(0, maxResults);
  const headers = ["Evaluation Name", "Status", "Total Logs", "Passed", "Failed", "Pass Rate", "Dataset ID"];
  const rows: Record<string, string>[] = shown.map((e) => ({
    "Evaluation Name": e.name,
    "Status": e.status,
    "Total Logs": String(e.total_logs),
    "Passed": String(e.passed_logs),
    "Failed": String(e.failed_logs),
    "Pass Rate": e.pass_rate.toFixed(2),
    "Dataset ID": e.dataset_id,
  }));
  const csv = formatCSV(headers, rows);
  return `## Evaluation Quality Scores\n\n${csv}`;
}

function formatBillingSection(billing: BillingSummary | null): string {
  if (!billing) return "## Billing Correlation\n\nBilling data unavailable for this period.";
  const lines = [
    `Period: ${billing.period_start} → ${billing.period_end}`,
    `Requests: ${billing.total_requests}`,
    `Bytes: ${billing.total_bytes}`,
  ];
  if (billing.components.length > 0) {
    lines.push("Components:");
    for (const c of billing.components) {
      lines.push(`  ${c.name}: $${c.cost.toFixed(4)} (${c.quantity} ${c.unit})`);
    }
  }
  return `## Billing Correlation\n\n${lines.join("\n")}`;
}

function buildSummarySection(
  mode: string,
  data: {
    totalCost: number;
    costAnomalyDetected: boolean;
    costGroups: CostGroup[];
    degradedEvaluations: EvaluationWithRate[];
    escalationNeeded: boolean;
  },
): string {
  const items: string[] = [];
  if (mode === "cost") {
    items.push(`Total gateway spend: $${data.totalCost.toFixed(6)}`);
    const top = data.costGroups.slice(0, 3)
      .map((g) => `${g.provider}/${g.model} ($${g.totalCost.toFixed(6)})`)
      .join(", ");
    items.push(`Top cost drivers: ${top || "None"}`);
    if (data.costAnomalyDetected) {
      items.push("Anomaly: single provider/model accounts for >50% of spend — review budget limits");
    }
  } else {
    if (data.escalationNeeded) {
      items.push(`${data.degradedEvaluations.length} evaluation(s) below 80% pass rate — escalate to model owner`);
      for (const e of data.degradedEvaluations) {
        items.push(`  - ${e.name}: ${(e.pass_rate * 100).toFixed(1)}% pass rate`);
      }
    } else {
      items.push("All evaluations meet the 80% pass rate quality baseline");
    }
  }
  return `## Audit Summary & Recommendations\n\n${items.map((i) => `- ${i}`).join("\n")}`;
}

function buildHints(
  mode: string,
  data: {
    costAnomalyDetected: boolean;
    escalationNeeded: boolean;
    degradedEvaluations: EvaluationWithRate[];
    billingSummary: BillingSummary | null;
    costGroups: CostGroup[];
    degraded: string[];
  },
): string[] {
  const hints: string[] = [
    "Cost mode aggregates gateway log entries by provider/model to identify spend concentration and token usage patterns",
    "Quality mode computes pass_rate = passed_logs / total_logs per evaluation; values below 0.8 (80%) indicate degradation",
    "The billing/usage/paygo endpoint provides account-level paygo spend; AI Gateway costs are a subset of this total",
    "Detailed cost trend analysis over extended periods requires exporting gateway logs to external analytics via LogpushJob (EXTERNAL_DEPENDENCY)",
  ];
  if (mode === "cost" && data.costAnomalyDetected) {
    hints.push("Cost anomaly detected: a single provider/model combination accounts for more than 50% of total spend in the audit window");
  }
  if (mode === "quality" && data.escalationNeeded) {
    hints.push(`${data.degradedEvaluations.length} evaluation(s) below 80% pass rate — escalation to model owner recommended`);
  }
  if (mode === "cost" && data.costGroups.length === 0) {
    hints.push("No log entries found for the specified period — verify the gateway has collect_logs enabled and the time range is correct");
  }
  if (data.billingSummary === null) {
    hints.push("Billing data unavailable — paygo billing endpoint returned an error; cost totals reflect gateway log aggregates only");
  }
  if (data.degraded.length > 0) {
    hints.push(`Partial data: ${data.degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const gatewayOperationsAuditHandler = async (
  rawParams: GatewayOperationsAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as GatewayOperationsAuditParams;

  // Step 1 — c1: list gateways (CRITICAL, sequential)
  const allGateways = await fetchGateways(ctx, params);
  const gateways = params.gateway_id
    ? allGateways.filter((g) => g.id === params.gateway_id)
    : allGateways;

  if (gateways.length === 0) throw noDataError("AiGateway", "gateway operations audit");

  const targetId = params.gateway_id ?? gateways[0]!.id;

  // Step 2 — c2: get gateway detail (CRITICAL, sequential, depends on c1)
  const detailResult = await fetchGatewayDetail(ctx, params, targetId);
  const targetGateway = Object.assign({}, gateways[0], detailResult) as GatewayRecord;

  // Step 3 — c3, c4, c5: parallel enrichment (Promise.allSettled)
  const [logsResult, evalsResult, billingResult] = await Promise.allSettled([
    fetchLogs(ctx, params, targetId),
    fetchEvaluations(ctx, params, targetId),
    fetchBilling(ctx, params),
  ]);

  const logs = logsResult.status === "fulfilled" ? logsResult.value : [];
  const rawEvals = evalsResult.status === "fulfilled" ? evalsResult.value : [];
  const billingRaw = billingResult.status === "fulfilled" ? billingResult.value : null;

  const degraded: string[] = [];
  if (logsResult.status === "rejected") degraded.push("GatewayLogs");
  if (evalsResult.status === "rejected") degraded.push("Evaluations");

  // Step 4 — t3: aggregate mode-specific data
  const costGroups = aggregateCostGroups(logs);
  const evaluations = computeEvaluationWithRates(rawEvals);

  // Step 5 — t4: billing context
  const billingSummary = buildBillingSummary(billingRaw);

  // Step 6 — t5: audit report computations
  const totalCost = costGroups.reduce((acc, g) => acc + g.totalCost, 0);
  const costAnomalyDetected =
    costGroups.length > 0 && totalCost > 0 && costGroups[0]!.totalCost / totalCost > 0.5;
  const degradedEvaluations = evaluations.filter((e) => e.pass_rate < 0.8);
  const escalationNeeded = degradedEvaluations.length > 0;

  // Step 7 — format output sections
  const periodLabel = `${params.from ?? "N/A"} → ${params.to ?? "N/A"}`;
  const contextLine = `AI Gateway audit for account ${params.account_id} | Mode: ${params.mode} | Period: ${periodLabel} | Gateways found: ${gateways.length}`;

  const sections: string[] = [
    contextLine,
    formatGatewaySection(targetGateway),
    params.mode === "cost"
      ? formatCostSection(costGroups)
      : formatQualitySection(evaluations),
    formatBillingSection(billingSummary),
    buildSummarySection(params.mode, {
      totalCost,
      costAnomalyDetected,
      costGroups,
      degradedEvaluations,
      escalationNeeded,
    }),
  ];

  const content = sections.filter(Boolean).join("\n\n");
  const primaryRows = params.mode === "cost" ? costGroups.length : evaluations.length;
  const shownRows = Math.min(primaryRows, getMaxResults("concise"));

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, primaryRows, shownRows, 0,
  );

  // Step 8 — hints
  const hints = buildHints(params.mode, {
    costAnomalyDetected,
    escalationNeeded,
    degradedEvaluations,
    billingSummary,
    costGroups,
    degraded,
  });

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning
void GatewayOperationsAuditInput;
