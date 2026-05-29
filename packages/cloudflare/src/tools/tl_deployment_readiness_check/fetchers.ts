import type { ToolContext } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import type {
  WorkerScript,
  WorkerSettingsResult,
  KvNamespace,
  D1Database,
  R2Bucket,
  SecretsStoreItem,
  PagesProjectInfo,
} from "./types.js";

// ─── Fetch helpers ────────────────────────────────────────────────

export async function fetchWorkerScripts(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<WorkerScript[]>> {
  return ctx.provider.get<WorkerScript[]>(
    `/accounts/${accountId}/workers/scripts`,
  );
}

export async function fetchWorkerSettings(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  scriptName: string,
): Promise<CloudflareResponse<WorkerSettingsResult>> {
  return ctx.provider.get<WorkerSettingsResult>(
    `/accounts/${accountId}/workers/scripts/${scriptName}/settings`,
  );
}

export async function fetchKvNamespaces(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<KvNamespace[]>> {
  return ctx.provider.get<KvNamespace[]>(
    `/accounts/${accountId}/storage/kv/namespaces`,
  );
}

export async function fetchD1Databases(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<D1Database[]>> {
  return ctx.provider.get<D1Database[]>(
    `/accounts/${accountId}/d1/database`,
  );
}

export async function fetchR2Buckets(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<{ buckets: R2Bucket[] }>> {
  return ctx.provider.get<{ buckets: R2Bucket[] }>(
    `/accounts/${accountId}/r2/buckets`,
  );
}

export async function fetchSecretsStores(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<SecretsStoreItem[]>> {
  return ctx.provider.get<SecretsStoreItem[]>(
    `/accounts/${accountId}/secrets_store/stores`,
  );
}

export async function fetchPagesProject(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  projectName: string,
): Promise<CloudflareResponse<PagesProjectInfo>> {
  return ctx.provider.get<PagesProjectInfo>(
    `/accounts/${accountId}/pages/projects/${projectName}`,
  );
}
