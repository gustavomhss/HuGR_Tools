import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type { PipelineInfrastructureSurveyParams } from "./types.js";
import type {
  EnrichedQueue, TransformedPipeline, TransformedR2Bucket,
  EnrichedHyperdrive, TransformedWorker, InfrastructureSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";

// ─── API response types ──────────────────────────────────────────

interface QueueConsumerSettings {
  batch_size?: number;
  max_retries?: number;
  max_wait_time_ms?: number;
  visibility_timeout_ms?: number;
  dead_letter_queue?: string | null;
}

interface QueueConsumer {
  consumer_id: string;
  script: string;
  type: string;
  settings?: QueueConsumerSettings;
}

interface QueueListItem {
  queue_id: string;
  queue_name: string;
  created_on: string;
  modified_on: string;
  producers_total_count: number;
  consumers_total_count: number;
  producers: Array<{ script: string; type: string }>;
  consumers: QueueConsumer[];
}

interface PipelineListItem {
  id: string;
  name: string;
  source?: Array<{ type: string; format?: string }>;
  transforms?: Array<{ script?: string }>;
  destination?: { type?: string; path?: { bucket?: string; prefix?: string } };
}

interface R2BucketItem {
  name: string;
  creation_date: string;
  location?: string;
  storage_class?: string;
}

interface HyperdriveListItem {
  id: string;
  name: string;
  origin?: { database?: string; host?: string; port?: number; scheme?: string; user?: string };
  caching?: { disabled?: boolean; max_age?: number; stale_while_revalidate?: number };
}

interface WorkerListItem {
  id: string;
  usage_model?: string;
  created_on: string;
  modified_on: string;
  logpush?: boolean;
  placement?: { mode?: string };
  bindings?: Array<{ type: string; name: string }>;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchQueues(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  perPage: number,
): Promise<QueueListItem[]> {
  const resp = await ctx.provider.get<QueueListItem[]>(`/accounts/${accountId}/queues`, {
    per_page: String(perPage),
  });
  return resp.result ?? [];
}

async function fetchQueueDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  queueId: string,
): Promise<QueueListItem | null> {
  const resp = await ctx.provider.get<QueueListItem>(`/accounts/${accountId}/queues/${queueId}`, {});
  return resp.result ?? null;
}

async function fetchPipelines(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<PipelineListItem[]> {
  const resp = await ctx.provider.get<PipelineListItem[]>(`/accounts/${accountId}/pipelines/v1/pipelines`, {});
  return resp.result ?? [];
}

async function fetchR2Buckets(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  perPage: number,
): Promise<{ buckets: R2BucketItem[] }> {
  const resp = await ctx.provider.get<{ buckets: R2BucketItem[] }>(`/accounts/${accountId}/r2/buckets`, {
    per_page: String(perPage),
  });
  return resp.result ?? { buckets: [] };
}

async function fetchHyperdriveConfigs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<HyperdriveListItem[]> {
  const resp = await ctx.provider.get<HyperdriveListItem[]>(`/accounts/${accountId}/hyperdrive/configs`, {});
  return resp.result ?? [];
}

async function fetchHyperdriveDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  hyperdriveId: string,
): Promise<(HyperdriveListItem & { mtls?: { ca_certificate_id?: string } }) | null> {
  const resp = await ctx.provider.get<HyperdriveListItem & { mtls?: { ca_certificate_id?: string } }>(
    `/accounts/${accountId}/hyperdrive/configs/${hyperdriveId}`,
    {},
  );
  return resp.result ?? null;
}

async function fetchWorkers(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<WorkerListItem[]> {
  const resp = await ctx.provider.get<WorkerListItem[]>(`/accounts/${accountId}/workers/scripts`, {});
  return resp.result ?? [];
}

// ─── Transform helpers ───────────────────────────────────────────

function transformQueues(
  rawQueues: QueueListItem[],
  queueDetail: QueueListItem | null,
): EnrichedQueue[] {
  const base: EnrichedQueue[] = rawQueues.map((q) => ({
    queue_id: q.queue_id,
    queue_name: q.queue_name,
    producers_count: q.producers_total_count,
    consumers_count: q.consumers_total_count,
    created_on: q.created_on,
    has_dlq: q.consumers?.some((c) => !!c.settings?.dead_letter_queue) ?? false,
    dlq_name: q.consumers?.find((c) => !!c.settings?.dead_letter_queue)?.settings?.dead_letter_queue ?? null,
    batch_size: null,
    max_retries: null,
    max_wait_time_ms: null,
    visibility_timeout_ms: null,
    detail_available: false,
  }));

  if (!queueDetail) return base;
  const settings = queueDetail.consumers?.[0]?.settings;
  return base.map((q) =>
    q.queue_id === queueDetail.queue_id
      ? {
          ...q,
          batch_size: settings?.batch_size ?? null,
          max_retries: settings?.max_retries ?? null,
          max_wait_time_ms: settings?.max_wait_time_ms ?? null,
          visibility_timeout_ms: settings?.visibility_timeout_ms ?? null,
          detail_available: true,
        }
      : q,
  );
}

function transformPipelines(raw: PipelineListItem[]): TransformedPipeline[] {
  return raw.map((p) => ({
    id: p.id,
    name: p.name,
    source_types: p.source?.map((s) => s.type) ?? [],
    source_formats: p.source?.map((s) => s.format).filter((f): f is string => !!f) ?? [],
    transforms_count: p.transforms?.length ?? 0,
    transform_scripts: p.transforms?.map((t) => t.script).filter((s): s is string => !!s) ?? [],
    destination_type: p.destination?.type ?? null,
    destination_bucket: p.destination?.path?.bucket ?? null,
    destination_prefix: p.destination?.path?.prefix ?? null,
  }));
}

function transformR2Buckets(raw: R2BucketItem[]): TransformedR2Bucket[] {
  return raw.map((b) => ({
    name: b.name,
    creation_date: b.creation_date,
    location: b.location ?? null,
    storage_class: b.storage_class ?? "Standard",
  }));
}

function transformHyperdrive(
  raw: HyperdriveListItem[],
  detail: (HyperdriveListItem & { mtls?: { ca_certificate_id?: string } }) | null,
): EnrichedHyperdrive[] {
  const base: EnrichedHyperdrive[] = raw.map((hd) => ({
    id: hd.id,
    name: hd.name,
    origin_host: hd.origin?.host ?? null,
    origin_port: hd.origin?.port ?? null,
    origin_scheme: hd.origin?.scheme ?? null,
    origin_database: hd.origin?.database ?? null,
    origin_user: hd.origin?.user ?? null,
    caching_disabled: hd.caching?.disabled ?? false,
    cache_max_age: hd.caching?.max_age ?? null,
    cache_stale_while_revalidate: hd.caching?.stale_while_revalidate ?? null,
    has_mtls: false,
    mtls_ca_certificate_id: null,
    detail_available: false,
  }));

  if (!detail) return base;
  return base.map((h) =>
    h.id === detail.id
      ? {
          ...h,
          has_mtls: !!detail.mtls?.ca_certificate_id,
          mtls_ca_certificate_id: detail.mtls?.ca_certificate_id ?? null,
          detail_available: true,
        }
      : h,
  );
}

function transformWorkers(raw: WorkerListItem[]): TransformedWorker[] {
  const mapped = raw.map((w) => ({
    id: w.id,
    usage_model: w.usage_model ?? null,
    created_on: w.created_on,
    modified_on: w.modified_on,
    logpush: w.logpush ?? false,
    placement_mode: w.placement?.mode ?? null,
    has_queue_binding: w.bindings?.some((b) => b.type === "queue") ?? false,
    has_r2_binding: w.bindings?.some((b) => b.type === "r2") ?? false,
    has_hyperdrive_binding: w.bindings?.some((b) => b.type === "hyperdrive") ?? false,
    pipeline_bindings:
      w.bindings
        ?.filter((b) => b.type === "queue" || b.type === "r2" || b.type === "hyperdrive")
        .map((b) => `${b.type}:${b.name}`) ?? [],
  }));
  return mapped.filter(
    (w) => w.has_queue_binding || w.has_r2_binding || w.has_hyperdrive_binding,
  );
}

// ─── Compute summary ─────────────────────────────────────────────

function computeSummary(
  queues: EnrichedQueue[],
  pipelines: TransformedPipeline[],
  r2: TransformedR2Bucket[],
  hyperdrive: EnrichedHyperdrive[],
  workers: TransformedWorker[],
): InfrastructureSummary {
  return {
    total_queues: queues.length,
    total_pipelines: pipelines.length,
    total_r2_buckets: r2.length,
    total_hyperdrive_configs: hyperdrive.length,
    total_pipeline_workers: workers.length,
    queues_with_dlq: queues.filter((q) => q.has_dlq).length,
    queues_with_consumers: queues.filter((q) => q.consumers_count > 0).length,
    pipelines_with_transforms: pipelines.filter((p) => p.transforms_count > 0).length,
    r2_locations: [...new Set(r2.map((b) => b.location).filter((l): l is string => !!l))],
    hyperdrive_schemes: [
      ...new Set(hyperdrive.map((h) => h.origin_scheme).filter((s): s is string => !!s)),
    ],
    workers_with_multiple_bindings: workers.filter(
      (w) =>
        [w.has_queue_binding, w.has_r2_binding, w.has_hyperdrive_binding].filter(Boolean).length >
        1,
    ).length,
  };
}

// ─── Row builders ─────────────────────────────────────────────────

function buildSummaryRows(s: InfrastructureSummary): Record<string, string>[] {
  return [
    {
      "Primitive": "Queues",
      "Count": String(s.total_queues),
      "Notes": `${s.queues_with_consumers} with consumers; ${s.queues_with_dlq} with DLQ`,
    },
    {
      "Primitive": "Pipelines",
      "Count": String(s.total_pipelines),
      "Notes": `${s.pipelines_with_transforms} with transforms`,
    },
    {
      "Primitive": "R2 Buckets",
      "Count": String(s.total_r2_buckets),
      "Notes": s.r2_locations.length > 0 ? `Locations: ${s.r2_locations.join(", ")}` : "No locations",
    },
    {
      "Primitive": "Hyperdrive",
      "Count": String(s.total_hyperdrive_configs),
      "Notes":
        s.hyperdrive_schemes.length > 0
          ? `Schemes: ${s.hyperdrive_schemes.join(", ")}`
          : "No configs",
    },
    {
      "Primitive": "Consumer Workers",
      "Count": String(s.total_pipeline_workers),
      "Notes": `${s.workers_with_multiple_bindings} with multiple bindings`,
    },
  ];
}

function buildQueueRows(queues: EnrichedQueue[]): Record<string, string>[] {
  return queues.map((q) => ({
    "Queue Name": q.queue_name,
    "Producers": String(q.producers_count),
    "Consumers": String(q.consumers_count),
    "Has DLQ": String(q.has_dlq),
    "DLQ Name": q.dlq_name ?? "",
    "Batch Size": q.batch_size !== null ? String(q.batch_size) : "",
    "Max Retries": q.max_retries !== null ? String(q.max_retries) : "",
  }));
}

function buildPipelineRows(pipelines: TransformedPipeline[]): Record<string, string>[] {
  return pipelines.map((p) => ({
    "Pipeline Name": p.name,
    "Source Types": p.source_types.join(", "),
    "Transforms": String(p.transforms_count),
    "Destination Bucket": p.destination_bucket ?? "",
    "Destination Prefix": p.destination_prefix ?? "",
  }));
}

function buildR2Rows(r2: TransformedR2Bucket[]): Record<string, string>[] {
  return r2.map((b) => ({
    "Bucket Name": b.name,
    "Location": b.location ?? "",
    "Storage Class": b.storage_class,
    "Created": b.creation_date,
  }));
}

function buildHyperdriveRows(hyperdrive: EnrichedHyperdrive[]): Record<string, string>[] {
  return hyperdrive.map((h) => ({
    "Config Name": h.name,
    "Host": h.origin_host ?? "",
    "Port": h.origin_port !== null ? String(h.origin_port) : "",
    "Scheme": h.origin_scheme ?? "",
    "Database": h.origin_database ?? "",
    "Cache Max Age (s)": h.cache_max_age !== null ? String(h.cache_max_age) : "",
    "Caching Disabled": String(h.caching_disabled),
    "mTLS": h.has_mtls ? (h.mtls_ca_certificate_id ?? "true") : "false",
  }));
}

function buildWorkerRows(workers: TransformedWorker[]): Record<string, string>[] {
  return workers.map((w) => ({
    "Worker Name": w.id,
    "Usage Model": w.usage_model ?? "",
    "Queue Binding": String(w.has_queue_binding),
    "R2 Binding": String(w.has_r2_binding),
    "Hyperdrive Binding": String(w.has_hyperdrive_binding),
    "Pipeline Bindings": w.pipeline_bindings.join(", "),
  }));
}

// ─── Hints builder ────────────────────────────────────────────────

function buildHints(s: InfrastructureSummary, degraded: string[]): string[] {
  const hints: string[] = [
    "Queue consumer settings (batch_size, max_retries, max_wait_time_ms) are returned only for the first queue via GET_ONE — remaining queues show LIST-level data only.",
    "Hyperdrive mTLS configuration (ca_certificate_id) is returned only for the first Hyperdrive config via GET_ONE — remaining configs show LIST-level data only.",
    "Worker bindings data availability in the LIST response depends on the API — if bindings are absent, has_queue_binding, has_r2_binding, and has_hyperdrive_binding default to false.",
    "R2 bucket lifecycle rules and event notification configurations require separate per-bucket calls not included in this survey.",
    "End-to-end message tracing across Queue, Pipeline, and R2 archival requires manual timestamp correlation — no unified trace or correlation ID is available across primitives.",
  ];

  if (s.queues_with_dlq === 0 && s.total_queues > 0) {
    hints.push(
      "No queues have a Dead Letter Queue (DLQ) configured. Consider adding a DLQ to production queues to prevent message loss on processing failures.",
    );
  }
  if (s.total_pipelines === 0) {
    hints.push(
      "No transformation pipelines found. If you plan to use Cloudflare Pipelines for data transformation, none are currently configured in this account.",
    );
  }
  if (s.total_hyperdrive_configs === 0) {
    hints.push(
      "No Hyperdrive database connections configured. If your pipeline design requires database connectivity from Workers, Hyperdrive connections must be created first.",
    );
  }
  if (s.total_pipeline_workers === 0 && s.total_queues > 0) {
    hints.push(
      "Queues exist but no consumer Workers with queue bindings were found. Queues without consumers will accumulate unprocessed messages.",
    );
  }
  if (s.workers_with_multiple_bindings > 0) {
    hints.push(
      `${s.workers_with_multiple_bindings} worker(s) bind to multiple pipeline primitives (e.g., Queue + R2 or Queue + Hyperdrive), indicating orchestrator patterns that could serve as templates for new pipeline designs.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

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

  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // ── Step 5: Hints ──────────────────────────────────────────────
  const hints = buildHints(summary, degraded);

  return { content: trimmed, hints, pagination };
};
