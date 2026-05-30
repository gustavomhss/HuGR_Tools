import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { StorageComplianceSnapshotInput } from "./schema.js";
import type {
  StorageComplianceSnapshotParams,
  StorageConfigResponse,
  BucketResponse,
  ProcessedBucket,
  StorageSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchStorageConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<StorageConfigResponse> {
  return ctx.provider.supabase.get<StorageConfigResponse>(
    `/v1/projects/${params.project_ref}/config/storage`,
  );
}

async function fetchBuckets(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<BucketResponse[]> {
  return ctx.provider.supabase.get<BucketResponse[]>(
    `/v1/projects/${params.project_ref}/storage/buckets`,
  );
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveFileSizeLimit(limit: number | null): string {
  if (limit === null) return "Unlimited";
  return `${(limit / 1048576).toFixed(2)} MB`;
}

function deriveMimeTypes(mimeTypes: string[] | null): string {
  if (!mimeTypes || mimeTypes.length === 0) return "All types allowed";
  return mimeTypes.join(", ");
}

function formatDate(iso: string): string {
  return iso.split("T")[0] ?? iso;
}

// ─── Transform helpers ───────────────────────────────────────────

function processBuckets(buckets: BucketResponse[]): ProcessedBucket[] {
  return buckets
    .map((b) => ({
      name: b.name,
      visibility: b.public ? "Public" : "Private",
      sizeLimit: b.file_size_limit === null
        ? "Inherits global"
        : `${(b.file_size_limit / 1048576).toFixed(2)} MB`,
      mimeRestrictions: !b.allowed_mime_types || b.allowed_mime_types.length === 0
        ? "Inherits global"
        : b.allowed_mime_types.join(", "),
      createdAt: formatDate(b.created_at),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function computeSummary(processed: ProcessedBucket[]): StorageSummary {
  return {
    totalBuckets: processed.length,
    publicBucketCount: processed.filter((b) => b.visibility === "Public").length,
    privateBucketCount: processed.filter((b) => b.visibility === "Private").length,
  };
}

// ─── Output helpers ──────────────────────────────────────────────

function buildConfigKV(
  config: StorageConfigResponse,
  displayFileSizeLimit: string,
  displayMimeTypes: string,
): string {
  const s3Enabled = config.features?.s3Protocol?.enabled ?? config.s3_enabled ?? false;
  const imgTransform = config.features?.imageTransformation?.enabled ?? false;
  return [
    `File Size Limit: ${displayFileSizeLimit}`,
    `Allowed MIME Types: ${displayMimeTypes}`,
    `S3 Compatible: ${s3Enabled ? "Yes" : "No"}`,
    `Image Transformation: ${imgTransform ? "Enabled" : "Disabled"}`,
  ].join("\n");
}

function buildHints(
  config: StorageConfigResponse,
  summary: StorageSummary,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "file_size_limit is stored in bytes. The snapshot converts this to MB for readability (1 MB = 1,048,576 bytes).",
    "Buckets with public: true are accessible without authentication — verify intentional exposure in compliance reviews.",
    "allowed_mime_types: null means all MIME types are accepted by the storage service or bucket.",
  ];
  if (summary.publicBucketCount > 0) {
    hints.push(
      `${summary.publicBucketCount} public bucket(s) detected — confirm intentional public access for compliance documentation.`,
    );
  }
  const effectiveFileSizeLimit = config.fileSizeLimit ?? config.file_size_limit ?? null;
  if (effectiveFileSizeLimit === null) {
    hints.push("No global file size limit is configured — per-bucket limits (if any) apply independently.");
  }
  if (summary.totalBuckets === 0) {
    hints.push("No storage buckets found for this project — storage service may not be in active use.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const storageComplianceSnapshotHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as StorageComplianceSnapshotParams;

  // Step 1: Fetch (parallel — c1 CRITICAL, c2 ENRICHMENT)
  const [configResult, bucketsResult] = await Promise.allSettled([
    fetchStorageConfig(ctx, params),
    fetchBuckets(ctx, params),
  ]);

  if (configResult.status === "rejected") {
    throw noDataError("StorageConfig", `project ${params.project_ref}`);
  }

  const storageConfig = configResult.value;
  const rawBuckets = bucketsResult.status === "fulfilled" ? bucketsResult.value : [];
  const degraded: string[] = [];
  if (bucketsResult.status === "rejected") degraded.push("StorageBuckets");

  // Step 2: Transform (t1, t2, t3)
  // API returns camelCase (fileSizeLimit) — fallback to snake_case for compat
  const fileSizeLimit = storageConfig.fileSizeLimit ?? storageConfig.file_size_limit ?? null;
  const allowedMimeTypes = storageConfig.allowed_mime_types ?? null;
  const displayFileSizeLimit = deriveFileSizeLimit(fileSizeLimit);
  const displayMimeTypes = deriveMimeTypes(allowedMimeTypes);
  const processed = processBuckets(rawBuckets);
  const summary = computeSummary(processed);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = processed.length;
  const shown = processed.slice(0, maxResults);

  const kvSection = buildConfigKV(storageConfig, displayFileSizeLimit, displayMimeTypes);
  const headers = ["Bucket Name", "Visibility", "Size Limit", "MIME Restrictions", "Created At"];
  const rows: Record<string, string>[] = shown.map((b) => ({
    "Bucket Name": b.name,
    "Visibility": b.visibility,
    "Size Limit": b.sizeLimit,
    "MIME Restrictions": b.mimeRestrictions,
    "Created At": b.createdAt,
  }));

  const contextLine = `Storage compliance snapshot for project ${params.project_ref} — ${summary.totalBuckets} buckets (${summary.publicBucketCount} public, ${summary.privateBucketCount} private)`;
  const content = [
    contextLine,
    "",
    "## Storage Service Configuration",
    kvSection,
    "",
    "## Bucket Inventory",
    formatCSV(headers, rows),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 4: Hints
  const hints = buildHints(storageConfig, summary, degraded);

  return { content: trimmed, hints, pagination };
};

void StorageComplianceSnapshotInput;
