import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type { PipelineInfrastructureSurveyParams } from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import {
  fetchQueues,
  fetchQueueDetail,
  fetchPipelines,
  fetchR2Buckets,
  fetchHyperdriveConfigs,
  fetchHyperdriveDetail,
  fetchWorkers,
} from "./fetchers.js";
import {
  transformQueues,
  transformPipelines,
  transformR2Buckets,
  transformHyperdrive,
  transformWorkers,
  computeSummary,
  buildSummaryRows,
  buildQueueRows,
  buildPipelineRows,
  buildR2Rows,
  buildHyperdriveRows,
  buildWorkerRows,
  buildHints,
} from "./synthesize.js";

// ─── Handler ──────────────────────────────────────────────────────

export const pipelineInfrastructureSurveyHandler = async (
  rawParams: PipelineInfrastructureSurveyParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PipelineInfrastructureSurveyParams;
  const perPage = params.per_page ?? 50;

  // ── Step 1: First wave (parallel) ──────────────────────────────
  const [rQueues, rPipelines, rR2, rHyperdrive, rWorkers] = await Promise.allSettled([
    fetchQueues(ctx, params.account_id, perPage),
    fetchPipelines(ctx, params.account_id),
    fetchR2Buckets(ctx, params.account_id, perPage),
    fetchHyperdriveConfigs(ctx, params.account_id),
    fetchWorkers(ctx, params.account_id),
  ]);

  // c1 is CRITICAL — raise on failure
  if (rQueues.status === "rejected") throw rQueues.reason;

  const rawQueues = rQueues.value;
  const rawHyperdrives =
    rHyperdrive.status === "fulfilled" ? rHyperdrive.value : [];

  const degraded: string[] = [];
  if (rPipelines.status === "rejected") degraded.push("Pipelines");
  if (rR2.status === "rejected") degraded.push("R2Buckets");
  if (rHyperdrive.status === "rejected") degraded.push("Hyperdrive");
  if (rWorkers.status === "rejected") degraded.push("Workers");

  // ── Step 2: Second wave (enrichment, sequential) ───────────────
  const firstQueueId = rawQueues[0]?.queue_id;
  const firstHyperdriveId = rawHyperdrives[0]?.id;

  const [rQueueDetail, rHyperdriveDetail] = await Promise.allSettled([
    firstQueueId
      ? fetchQueueDetail(ctx, params.account_id, firstQueueId)
      : Promise.resolve(null),
    firstHyperdriveId
      ? fetchHyperdriveDetail(ctx, params.account_id, firstHyperdriveId)
      : Promise.resolve(null),
  ]);

  const queueDetail =
    rQueueDetail.status === "fulfilled" ? rQueueDetail.value : null;
  const hyperdriveDetail =
    rHyperdriveDetail.status === "fulfilled" ? rHyperdriveDetail.value : null;

  // ── Step 3: Transform ─────────────────────────────────────────
  const enrichedQueues = transformQueues(rawQueues, queueDetail);
  const pipelines = transformPipelines(
    rPipelines.status === "fulfilled" ? rPipelines.value : [],
  );
  const r2Buckets = transformR2Buckets(
    rR2.status === "fulfilled" ? (rR2.value?.buckets ?? []) : [],
  );
  const enrichedHyperdrive = transformHyperdrive(rawHyperdrives, hyperdriveDetail);
  const workers = transformWorkers(
    rWorkers.status === "fulfilled" ? rWorkers.value : [],
  );
  const summary = computeSummary(enrichedQueues, pipelines, r2Buckets, enrichedHyperdrive, workers);

  // ── Step 4: Format output ──────────────────────────────────────
  const maxResults = getMaxResults("concise");

  const contextLine =
    `Surveyed ${summary.total_queues} queues, ${summary.total_pipelines} pipelines, ` +
    `${summary.total_r2_buckets} R2 buckets, ${summary.total_hyperdrive_configs} Hyperdrive configs, ` +
    `and ${summary.total_pipeline_workers} consumer workers in account ${params.account_id}`;

  const summaryCSV = formatCSV(
    ["Primitive", "Count", "Notes"],
    buildSummaryRows(summary),
  );

  const shownQueues = enrichedQueues.slice(0, maxResults);
  const queuesCSV = formatCSV(
    ["Queue Name", "Producers", "Consumers", "Has DLQ", "DLQ Name", "Batch Size", "Max Retries"],
    buildQueueRows(shownQueues),
  );

  const shownPipelines = pipelines.slice(0, maxResults);
  const pipelinesCSV = formatCSV(
    ["Pipeline Name", "Source Types", "Transforms", "Destination Bucket", "Destination Prefix"],
    buildPipelineRows(shownPipelines),
  );

  const shownR2 = r2Buckets.slice(0, maxResults);
  const r2CSV = formatCSV(
    ["Bucket Name", "Location", "Storage Class", "Created"],
    buildR2Rows(shownR2),
  );

  const shownHyperdrive = enrichedHyperdrive.slice(0, maxResults);
  const hyperdriveCSV = formatCSV(
    ["Config Name", "Host", "Port", "Scheme", "Database", "Cache Max Age (s)", "Caching Disabled", "mTLS"],
    buildHyperdriveRows(shownHyperdrive),
  );

  const shownWorkers = workers.slice(0, maxResults);
  const workersCSV = formatCSV(
    ["Worker Name", "Usage Model", "Queue Binding", "R2 Binding", "Hyperdrive Binding", "Pipeline Bindings"],
    buildWorkerRows(shownWorkers),
  );

  const content = [
    contextLine,
    "",
    "## Pipeline Infrastructure Summary",
    summaryCSV,
    "",
    "## Queues",
    queuesCSV,
    "",
    "## Transformation Pipelines",
    pipelinesCSV,
    "",
    "## R2 Storage Buckets",
    r2CSV,
    "",
    "## Hyperdrive Database Connections",
    hyperdriveCSV,
    "",
    "## Consumer Workers",
    workersCSV,
  ].join("\n");

  const totalItems =
    enrichedQueues.length +
    pipelines.length +
    r2Buckets.length +
    enrichedHyperdrive.length +
    workers.length;
  const shownItems =
    shownQueues.length +
    shownPipelines.length +
    shownR2.length +
    shownHyperdrive.length +
    shownWorkers.length;

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // ── Step 5: Hints ──────────────────────────────────────────────
  const hints = buildHints(summary, degraded);

  return { content: trimmed, hints, pagination };
};
