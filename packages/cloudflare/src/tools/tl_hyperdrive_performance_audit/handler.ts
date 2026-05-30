import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { HyperdrivePerformanceAuditInput } from "./schema.js";
import type {
  HyperdrivePerformanceAuditParams,
  HyperdriveConfig,
  HyperdriveConfigResponse,
  HyperdriveListResponse,
  D1DatabaseResponse,
  D1Baseline,
  WorkerListResponse,
  WorkerRow,
  ComparisonRow,
  ComparisonAggregates,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTargetConfig(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  hyperdriveId: string,
): Promise<CloudflareResponse<HyperdriveConfig>> {
  return ctx.provider.get<HyperdriveConfig>(
    `/accounts/${accountId}/hyperdrive/configs/${hyperdriveId}`,
  );
}

async function fetchAllConfigs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<HyperdriveConfig[]>> {
  return ctx.provider.get<HyperdriveConfig[]>(
    `/accounts/${accountId}/hyperdrive/configs`,
  );
}

async function fetchD1Database(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  d1DatabaseId: string,
): Promise<CloudflareResponse<D1DatabaseResponse["result"]>> {
  return ctx.provider.get<D1DatabaseResponse["result"]>(
    `/accounts/${accountId}/d1/database/${d1DatabaseId}`,
  );
}

async function fetchWorkers(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<WorkerListResponse["result"]>> {
  return ctx.provider.get<WorkerListResponse["result"]>(
    `/accounts/${accountId}/workers/scripts`,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeComparisonRows(
  comparisonConfigs: HyperdriveConfig[],
  targetConfig: HyperdriveConfig,
): ComparisonRow[] {
  return comparisonConfigs.map((config) => ({
    name: config.name,
    id: config.id,
    caching_enabled: String(!config.caching.disabled),
    max_age_s: String(config.caching.max_age ?? 0),
    stale_while_revalidate_s: String(config.caching.stale_while_revalidate ?? 0),
    same_origin_host: String(config.origin.host === targetConfig.origin.host),
  }));
}

function computeAggregates(comparisonConfigs: HyperdriveConfig[]): ComparisonAggregates {
  const peersWithCachingEnabled = comparisonConfigs.filter((c) => !c.caching.disabled).length;
  const peerCount = comparisonConfigs.length;
  const cachingPeers = comparisonConfigs.filter((c) => !c.caching.disabled);
  const avgMaxAge =
    cachingPeers.length > 0
      ? Math.round(cachingPeers.reduce((sum, c) => sum + (c.caching.max_age ?? 0), 0) / cachingPeers.length)
      : 0;
  return { peersWithCachingEnabled, peerCount, avgMaxAge };
}

function deriveD1Baseline(result: D1DatabaseResponse["result"] | null): D1Baseline | null {
  if (!result) return null;
  return {
    uuid: result.uuid,
    name: result.name,
    num_tables: result.num_tables,
    file_size_bytes: result.file_size,
    created_at: result.created_at,
  };
}

function buildRecommendations(
  targetConfig: HyperdriveConfig,
  aggregates: ComparisonAggregates,
  d1Baseline: D1Baseline | null,
  workerList: WorkerRow[],
): string[] {
  const recs: string[] = [];

  if (targetConfig.caching.disabled === true && aggregates.peersWithCachingEnabled > 0) {
    recs.push(
      `Enable caching: ${aggregates.peersWithCachingEnabled} of ${aggregates.peerCount} peer configs use caching with avg max_age of ${aggregates.avgMaxAge}s — consider setting caching.max_age to ${aggregates.avgMaxAge}s`,
    );
  }

  if (
    targetConfig.caching.disabled === false &&
    (targetConfig.caching.max_age ?? 0) < aggregates.avgMaxAge
  ) {
    recs.push(
      `Increase max_age: current ${targetConfig.caching.max_age ?? 0}s is below peer average of ${aggregates.avgMaxAge}s — increase to match or exceed peer average`,
    );
  }

  if ((targetConfig.caching.stale_while_revalidate ?? 0) === 0 && aggregates.peersWithCachingEnabled > 0) {
    recs.push(
      `Consider setting stale_while_revalidate > 0 to reduce cache miss latency spikes (${aggregates.peersWithCachingEnabled} peer configs use this pattern)`,
    );
  }

  if (d1Baseline !== null) {
    recs.push(
      `D1 database "${d1Baseline.name}" (${d1Baseline.num_tables} tables, ${d1Baseline.file_size_bytes} bytes) provides latency baseline — Hyperdrive caching should outperform direct D1 access for repeated read-heavy queries`,
    );
  }

  if (workerList.length > 0) {
    recs.push(
      `${workerList.length} Worker scripts found in account — inspect individual script bindings to identify which Workers consume this Hyperdrive config`,
    );
  }

  if (aggregates.peerCount === 0 && d1Baseline === null) {
    recs.push(
      "No peer configs or D1 baseline available — provide a d1_database_id for latency baseline or add more Hyperdrive configs for comparison",
    );
  }

  return recs;
}

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  return `### ${title}\n${lines}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const hyperdrivePerformanceAuditHandler = async (
  rawParams: HyperdrivePerformanceAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as HyperdrivePerformanceAuditParams;
  const accountId = params.account_id ?? "auto";

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchTargetConfig(ctx, accountId, params.hyperdrive_id),
    fetchAllConfigs(ctx, accountId),
    params.d1_database_id
      ? fetchD1Database(ctx, accountId, params.d1_database_id)
      : Promise.resolve(null),
    fetchWorkers(ctx, accountId),
  ]);

  if (r1.status === "rejected") throw noDataError("Hyperdrive", "performance audit");

  const targetResponse = r1.value;
  if (!targetResponse.result) throw noDataError("Hyperdrive", `config ${params.hyperdrive_id}`);

  const allConfigsResult = r2.status === "fulfilled" ? r2.value : null;
  if (!allConfigsResult?.result) throw noDataError("Hyperdrive", "config listing");

  const d1Result = r3.status === "fulfilled"
    ? (r3.value as CloudflareResponse<D1DatabaseResponse["result"]> | null)?.result ?? null
    : null;
  const workerResult = r4.status === "fulfilled" ? r4.value : null;

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("D1Database");
  if (r4.status === "rejected") degraded.push("Worker");

  // ── Step 2: Transform ───────────────────────────────────────
  // t1: Extract target config
  const targetConfig = targetResponse.result;

  // t2: Filter peer configs
  const comparisonConfigs = allConfigsResult.result.filter(
    (c) => c.id !== params.hyperdrive_id,
  );

  // t3: Compute comparison rows and aggregates
  const comparisonRows = computeComparisonRows(comparisonConfigs, targetConfig);
  const comparisonAggregates = computeAggregates(comparisonConfigs);

  // t4: Enrich D1 baseline
  const d1Baseline = deriveD1Baseline(d1Result);

  // t5: Extract worker list
  const workerList: WorkerRow[] = workerResult?.result
    ? workerResult.result.map((w) => ({
        script_name: w.id,
        created_on: w.created_on,
        modified_on: w.modified_on,
      }))
    : [];

  // t6: Build recommendations
  const recommendations = buildRecommendations(targetConfig, comparisonAggregates, d1Baseline, workerList);

  // ── Step 3: Format output ───────────────────────────────────

  // Section 1: Target config KV
  const targetKv: Record<string, string> = {
    ID: targetConfig.id,
    Name: targetConfig.name,
    "Origin Host": targetConfig.origin.host,
    "Origin Database": targetConfig.origin.database,
    "Origin Port": String(targetConfig.origin.port),
    "Origin Scheme": targetConfig.origin.scheme,
    "Caching Disabled": String(targetConfig.caching.disabled),
    "max_age (s)": String(targetConfig.caching.max_age ?? 0),
    "stale_while_revalidate (s)": String(targetConfig.caching.stale_while_revalidate ?? 0),
  };
  const targetSection = buildKvSection("Target Hyperdrive Configuration", targetKv);

  // Section 2: Peer comparison table
  const peerHeaders = ["Name", "ID", "Caching Enabled", "max_age (s)", "stale_while_revalidate (s)", "Same Origin Host"];
  const maxPeerRows = getMaxResults("concise");
  const shownPeers = comparisonRows.slice(0, maxPeerRows);
  const peerRecords: Record<string, string>[] = shownPeers.map((r) => ({
    "Name": r.name,
    "ID": r.id,
    "Caching Enabled": r.caching_enabled,
    "max_age (s)": r.max_age_s,
    "stale_while_revalidate (s)": r.stale_while_revalidate_s,
    "Same Origin Host": r.same_origin_host,
  }));
  const peerCsv = formatCSV(peerHeaders, peerRecords);
  const peerSection = `### Peer Configuration Comparison\n${peerCsv}`;

  // Section 3: D1 baseline KV
  let d1Section = "";
  if (d1Baseline !== null) {
    const d1Kv: Record<string, string> = {
      UUID: d1Baseline.uuid,
      Name: d1Baseline.name,
      "Num Tables": String(d1Baseline.num_tables),
      "File Size (bytes)": String(d1Baseline.file_size_bytes),
      "Created At": d1Baseline.created_at,
    };
    d1Section = buildKvSection("D1 Latency Baseline", d1Kv);
  }

  // Section 4: Worker scripts table
  const workerHeaders = ["Script Name", "Created On", "Modified On"];
  const maxWorkerRows = getMaxResults("concise");
  const shownWorkers = workerList.slice(0, maxWorkerRows);
  const workerRecords: Record<string, string>[] = shownWorkers.map((w) => ({
    "Script Name": w.script_name,
    "Created On": w.created_on,
    "Modified On": w.modified_on,
  }));
  const workerCsv = formatCSV(workerHeaders, workerRecords);
  const workerSection = `### Worker Scripts in Account\n${workerCsv}`;

  // Section 5: Recommendations list
  const recLines = recommendations.map((r) => `- ${r}`).join("\n");
  const recSection = `### Optimization Recommendations\n${recLines}`;

  const contextLine = `Auditing Hyperdrive config ${params.hyperdrive_id} against ${comparisonAggregates.peerCount} peer configs in account`;

  const sections = [targetSection, peerSection];
  if (d1Section) sections.push(d1Section);
  sections.push(workerSection, recSection);

  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const budget = getTokenBudget("concise", ctx.env);
  const totalPeers = comparisonRows.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalPeers, shownPeers.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Hyperdrive caching.disabled=true means all queries bypass the cache; caching.max_age controls how long query results are cached in seconds",
    "Hyperdrive pool utilization, connection reuse rates, and cache hit ratios are not exposed via the API — optimization recommendations are configuration-comparison-based only",
    "D1 file_size is reported in bytes; num_tables reflects schema breadth and can indicate query complexity potential",
  ];

  if (targetConfig.caching.disabled === true && comparisonAggregates.peersWithCachingEnabled > 0) {
    hints.push(
      `Target config has caching disabled while ${comparisonAggregates.peersWithCachingEnabled} of ${comparisonAggregates.peerCount} peer configs have caching enabled — enabling caching may significantly reduce origin query pressure`,
    );
  }

  if (comparisonRows.length === 0) {
    hints.push(
      "No peer Hyperdrive configurations found in account — configuration comparison unavailable; recommendations rely on D1 baseline data only",
    );
  }

  if (d1Baseline !== null) {
    hints.push(
      `D1 database '${d1Baseline.name}' has ${d1Baseline.num_tables} tables — use as latency baseline; Hyperdrive caching should outperform direct D1 access for repeated read-heavy query patterns`,
    );
  }

  if (workerList.length > 0) {
    hints.push(
      `${workerList.length} Worker scripts found in account — per-script binding inspection required to identify which Workers are consuming this Hyperdrive config`,
    );
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning
void HyperdrivePerformanceAuditInput;
