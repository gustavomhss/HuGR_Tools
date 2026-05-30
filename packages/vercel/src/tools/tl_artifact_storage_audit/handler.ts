import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { ArtifactStorageAuditInput } from "./schema.js";
import type {
  ArtifactStorageAuditParams,
  ArtifactStatusResponse,
  TeamResponse,
  ArtifactResponse,
  ArtifactSample,
  CacheStatus,
  TeamContext,
  StorageStats,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchArtifactStatus(
  ctx: ToolContext<VercelClient>,
  params: ArtifactStorageAuditParams,
): Promise<ArtifactStatusResponse> {
  return ctx.provider.get<ArtifactStatusResponse>("/v8/artifacts/status", {
    teamId: params.team_id,
  });
}

async function fetchTeam(
  ctx: ToolContext<VercelClient>,
  params: ArtifactStorageAuditParams,
): Promise<TeamResponse> {
  return ctx.provider.get<TeamResponse>(`/v2/teams/${params.team_id}`);
}

async function fetchPrimaryArtifact(
  ctx: ToolContext<VercelClient>,
  params: ArtifactStorageAuditParams,
): Promise<ArtifactResponse> {
  const hash = params.artifact_hashes[0];
  return ctx.provider.get<ArtifactResponse>(`/v8/artifacts/${hash}`, {
    teamId: params.team_id,
  });
}

async function fetchAdditionalArtifacts(
  ctx: ToolContext<VercelClient>,
  params: ArtifactStorageAuditParams,
): Promise<ArtifactResponse[]> {
  const hashes = params.artifact_hashes.slice(1, 11); // max 10 additional
  if (hashes.length === 0) return [];
  const results = await Promise.allSettled(
    hashes.map((hash) =>
      ctx.provider.get<ArtifactResponse>(`/v8/artifacts/${hash}`, {
        teamId: params.team_id,
      }),
    ),
  );
  return results
    .filter((r): r is PromiseFulfilledResult<ArtifactResponse> => r.status === "fulfilled")
    .map((r) => r.value);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeStorageStats(samples: ArtifactSample[]): StorageStats {
  const totalSampledSizeBytes = samples.reduce((sum, a) => sum + a.size, 0);
  const avgSizeBytes =
    samples.length > 0 ? Math.floor(totalSampledSizeBytes / samples.length) : 0;
  const largeArtifactCount = samples.filter((a) => a.size > 52428800).length;
  const tagBreakdown: Record<string, number> = {};
  for (const artifact of samples) {
    const tag = artifact.tag ?? "untagged";
    tagBreakdown[tag] = (tagBreakdown[tag] ?? 0) + 1;
  }
  const totalSampledSizeMB = (totalSampledSizeBytes / 1048576).toFixed(2);
  return { totalSampledSizeBytes, avgSizeBytes, largeArtifactCount, tagBreakdown, totalSampledSizeMB };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatCacheStatusSection(cs: CacheStatus): string {
  return [
    "## Cache Status",
    `Status: ${cs.status}`,
    `Remote Cache Enabled: ${String(cs.remoteCacheEnabled)}`,
  ].join("\n");
}

function formatTeamContextSection(tc: TeamContext): string {
  return [
    "## Team Context",
    `Name: ${tc.name}`,
    `Plan: ${tc.plan}`,
    `Slug: ${tc.slug}`,
    `Members: ${String(tc.memberCount)}`,
  ].join("\n");
}

function formatSummarySection(stats: StorageStats): string {
  const breakdown = Object.entries(stats.tagBreakdown)
    .map(([tag, count]) => `  ${tag}: ${String(count)}`)
    .join("\n");
  return [
    "## Storage Audit Summary",
    `Total Sampled Size: ${stats.totalSampledSizeMB} MB`,
    `Total Sampled Size (bytes): ${String(stats.totalSampledSizeBytes)}`,
    `Average Size (bytes): ${String(stats.avgSizeBytes)}`,
    `Large Artifacts (>50MB): ${String(stats.largeArtifactCount)}`,
    `Tag Breakdown:\n${breakdown}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const artifactStorageAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as ArtifactStorageAuditParams;
  validateRequiredString(params.team_id, "team_id");

  if (!params.artifact_hashes || params.artifact_hashes.length === 0) {
    return featureNotAvailableResult("Artifact Storage Audit", `No artifact hashes provided. Obtain artifact hashes from CI logs, Turborepo output, or build pipeline artifacts to audit.`);
  }

  // Step 1: Fetch all data in parallel (Tier B — Promise.allSettled)
  const [statusResult, teamResult, primaryResult, additionalResult] = await Promise.allSettled([
    fetchArtifactStatus(ctx, params),
    fetchTeam(ctx, params),
    fetchPrimaryArtifact(ctx, params),
    fetchAdditionalArtifacts(ctx, params),
  ]);

  // CRITICAL failures — re-throw
  if (statusResult.status === "rejected") {
    const featureMsg = isVercelFeatureError(statusResult.reason);
    if (featureMsg) return featureNotAvailableResult("Artifact Storage Audit", featureMsg);
    throw statusResult.reason;
  }
  if (teamResult.status === "rejected") {
    const featureMsg = isVercelFeatureError(teamResult.reason);
    if (featureMsg) return featureNotAvailableResult("Artifact Storage Audit", featureMsg);
    throw teamResult.reason;
  }
  if (primaryResult.status === "rejected") {
    const featureMsg = isVercelFeatureError(primaryResult.reason);
    if (featureMsg) return featureNotAvailableResult("Artifact Storage Audit", featureMsg);
    throw primaryResult.reason;
  }

  // Step 2: Extract (t1, t2)
  const rawStatus = statusResult.value;
  const cacheStatus: CacheStatus = {
    status: rawStatus.status ?? "unknown",
    remoteCacheEnabled: rawStatus.remoteCacheEnabled ?? false,
  };

  const rawTeam = teamResult.value;
  const teamContext: TeamContext = {
    id: rawTeam.id,
    name: rawTeam.name,
    slug: rawTeam.slug,
    plan: rawTeam.plan,
    memberCount: rawTeam.memberCount,
  };

  // Step 3: Merge (t3) + enrich (t5 partial)
  const additional = additionalResult.status === "fulfilled" ? additionalResult.value : [];
  const rawSamples: ArtifactResponse[] = [primaryResult.value, ...additional];
  const artifactSamples: ArtifactSample[] = rawSamples.map((a) => ({
    ...a,
    sizeMB: (a.size / 1048576).toFixed(2),
  }));

  // Step 4: Aggregate (t4)
  const storageStats = computeStorageStats(artifactSamples);
  const sampleCount = artifactSamples.length;

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sampleCount;
  const shown = artifactSamples.slice(0, maxResults);

  const headers = ["Hash", "Size (MB)", "Duration (ms)", "Tag"];
  const rows: Record<string, string>[] = shown.map((a) => ({
    "Hash": a.hash,
    "Size (MB)": a.sizeMB,
    "Duration (ms)": String(a.duration),
    "Tag": a.tag ?? "untagged",
  }));

  const contextLine = `Showing ${sampleCount} artifact samples for team ${teamContext.name} (${teamContext.plan} plan)`;
  const content = [
    contextLine,
    "",
    formatCacheStatusSection(cacheStatus),
    "",
    formatTeamContextSection(teamContext),
    "",
    `## Artifact Samples\n${formatCSV(headers, rows)}`,
    "",
    formatSummarySection(storageStats),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 6: Hints
  const hints: string[] = [
    "No Artifact LIST endpoint exists in the Vercel API — analysis requires artifact hashes provided by the user (obtain from CI logs, Turborepo output, or build pipeline artifacts)",
    "Artifact sizes are reported in bytes; divide by 1048576 to convert to megabytes",
    "Remote cache artifacts are content-addressed by SHA hash and scoped per team — the same hash content from different teams is stored separately and billed independently",
  ];

  if (cacheStatus.status !== "enabled") {
    hints.push(
      "Remote cache is not enabled for this team — artifact storage cost is zero but build caching benefits are inactive; enable via Turborepo Remote Cache settings",
    );
  }
  if (storageStats.largeArtifactCount > 0) {
    hints.push(
      `${storageStats.largeArtifactCount} sampled artifact(s) exceed 50MB — review these for bloated dependencies or unexpectedly large build outputs that inflate storage costs`,
    );
  }
  if (storageStats.avgSizeBytes > 10485760) {
    hints.push(
      "Average sampled artifact size exceeds 10MB — if representative of the full cache, total storage costs are likely elevated; investigate cache key scope and dependency boundaries",
    );
  }

  return { content: trimmed, hints, pagination };
};

void ArtifactStorageAuditInput;
