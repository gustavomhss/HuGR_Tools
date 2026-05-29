import type { ToolContext } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";

// ─── API response types ──────────────────────────────────────────

export interface QueueConsumerSettings {
  batch_size?: number;
  max_retries?: number;
  max_wait_time_ms?: number;
  visibility_timeout_ms?: number;
  dead_letter_queue?: string | null;
}

export interface QueueConsumer {
  consumer_id: string;
  script: string;
  type: string;
  settings?: QueueConsumerSettings;
}

export interface QueueListItem {
  queue_id: string;
  queue_name: string;
  created_on: string;
  modified_on: string;
  producers_total_count: number;
  consumers_total_count: number;
  producers: Array<{ script: string; type: string }>;
  consumers: QueueConsumer[];
}

export interface PipelineListItem {
  id: string;
  name: string;
  source?: Array<{ type: string; format?: string }>;
  transforms?: Array<{ script?: string }>;
  destination?: { type?: string; path?: { bucket?: string; prefix?: string } };
}

export interface R2BucketItem {
  name: string;
  creation_date: string;
  location?: string;
  storage_class?: string;
}

export interface HyperdriveListItem {
  id: string;
  name: string;
  origin?: { database?: string; host?: string; port?: number; scheme?: string; user?: string };
  caching?: { disabled?: boolean; max_age?: number; stale_while_revalidate?: number };
}

export interface WorkerListItem {
  id: string;
  usage_model?: string;
  created_on: string;
  modified_on: string;
  logpush?: boolean;
  placement?: { mode?: string };
  bindings?: Array<{ type: string; name: string }>;
}

// ─── Fetch helpers ───────────────────────────────────────────────

export async function fetchQueues(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  perPage: number,
): Promise<QueueListItem[]> {
  const resp = await ctx.provider.get<QueueListItem[]>(`/accounts/${accountId}/queues`, {
    per_page: String(perPage),
  });
  return resp.result ?? [];
}

export async function fetchQueueDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  queueId: string,
): Promise<QueueListItem | null> {
  const resp = await ctx.provider.get<QueueListItem>(`/accounts/${accountId}/queues/${queueId}`, {});
  return resp.result ?? null;
}

export async function fetchPipelines(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<PipelineListItem[]> {
  const resp = await ctx.provider.get<PipelineListItem[]>(`/accounts/${accountId}/pipelines/v1/pipelines`, {});
  return resp.result ?? [];
}

export async function fetchR2Buckets(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  perPage: number,
): Promise<{ buckets: R2BucketItem[] }> {
  const resp = await ctx.provider.get<{ buckets: R2BucketItem[] }>(`/accounts/${accountId}/r2/buckets`, {
    per_page: String(perPage),
  });
  return resp.result ?? { buckets: [] };
}

export async function fetchHyperdriveConfigs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<HyperdriveListItem[]> {
  const resp = await ctx.provider.get<HyperdriveListItem[]>(`/accounts/${accountId}/hyperdrive/configs`, {});
  return resp.result ?? [];
}

export async function fetchHyperdriveDetail(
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

export async function fetchWorkers(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<WorkerListItem[]> {
  const resp = await ctx.provider.get<WorkerListItem[]>(`/accounts/${accountId}/workers/scripts`, {});
  return resp.result ?? [];
}
