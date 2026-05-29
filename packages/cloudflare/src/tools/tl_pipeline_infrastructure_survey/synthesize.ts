import type {
  EnrichedQueue, TransformedPipeline, TransformedR2Bucket,
  EnrichedHyperdrive, TransformedWorker, InfrastructureSummary,
} from "./types.js";
import type {
  QueueListItem, PipelineListItem, R2BucketItem,
  HyperdriveListItem, WorkerListItem,
} from "./fetchers.js";

// ─── Transform helpers ───────────────────────────────────────────

export function transformQueues(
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

export function transformPipelines(raw: PipelineListItem[]): TransformedPipeline[] {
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

export function transformR2Buckets(raw: R2BucketItem[]): TransformedR2Bucket[] {
  return raw.map((b) => ({
    name: b.name,
    creation_date: b.creation_date,
    location: b.location ?? null,
    storage_class: b.storage_class ?? "Standard",
  }));
}

export function transformHyperdrive(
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

export function transformWorkers(raw: WorkerListItem[]): TransformedWorker[] {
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

export function computeSummary(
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

export function buildSummaryRows(s: InfrastructureSummary): Record<string, string>[] {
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

export function buildQueueRows(queues: EnrichedQueue[]): Record<string, string>[] {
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

export function buildPipelineRows(pipelines: TransformedPipeline[]): Record<string, string>[] {
  return pipelines.map((p) => ({
    "Pipeline Name": p.name,
    "Source Types": p.source_types.join(", "),
    "Transforms": String(p.transforms_count),
    "Destination Bucket": p.destination_bucket ?? "",
    "Destination Prefix": p.destination_prefix ?? "",
  }));
}

export function buildR2Rows(r2: TransformedR2Bucket[]): Record<string, string>[] {
  return r2.map((b) => ({
    "Bucket Name": b.name,
    "Location": b.location ?? "",
    "Storage Class": b.storage_class,
    "Created": b.creation_date,
  }));
}

export function buildHyperdriveRows(hyperdrive: EnrichedHyperdrive[]): Record<string, string>[] {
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

export function buildWorkerRows(workers: TransformedWorker[]): Record<string, string>[] {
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

export function buildHints(s: InfrastructureSummary, degraded: string[]): string[] {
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
