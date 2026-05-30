import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { RagDeploymentMonitorInput } from "./schema.js";
import type {
  RagDeploymentMonitorParams,
  AiSearchInstance,
  AiSearchInstanceDetailResponse,
  AiSearchJobsResponse,
  AiSearchStatsResponse,
  AiSearchSearchResponse,
  AiSearchChatResponse,
  InstanceConfig,
  JobSummary,
  IndexStats,
  SearchResults,
  ChatQuality,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError, sanitizeForError } from "../../adapter/cloudflare-errors.js";

void RagDeploymentMonitorInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchInstances(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AiSearchInstance[]>> {
  return ctx.provider.get<AiSearchInstance[]>(
    `/accounts/${accountId}/ai-search/instances`,
  );
}

async function fetchInstanceDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  instanceId: string,
): Promise<CloudflareResponse<AiSearchInstanceDetailResponse["result"]>> {
  return ctx.provider.get<AiSearchInstanceDetailResponse["result"]>(
    `/accounts/${accountId}/ai-search/instances/${instanceId}`,
  );
}

async function fetchInstanceJobs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  instanceId: string,
  perPage: number,
): Promise<CloudflareResponse<AiSearchJobsResponse["result"]>> {
  return ctx.provider.get<AiSearchJobsResponse["result"]>(
    `/accounts/${accountId}/ai-search/instances/${instanceId}/jobs`,
    { per_page: String(perPage) },
  );
}

async function fetchInstanceStats(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  instanceId: string,
): Promise<CloudflareResponse<AiSearchStatsResponse["result"]>> {
  return ctx.provider.get<AiSearchStatsResponse["result"]>(
    `/accounts/${accountId}/ai-search/instances/${instanceId}/stats`,
  );
}

async function fetchSearchResults(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  instanceId: string,
  query: string,
): Promise<CloudflareResponse<AiSearchSearchResponse["result"]>> {
  return ctx.provider.post<AiSearchSearchResponse["result"]>(
    `/accounts/${accountId}/ai-search/instances/${instanceId}/search`,
    { query },
  );
}

async function fetchChatCompletion(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  instanceId: string,
  query: string,
): Promise<CloudflareResponse<AiSearchChatResponse["result"]>> {
  return ctx.provider.post<AiSearchChatResponse["result"]>(
    `/accounts/${accountId}/ai-search/instances/${instanceId}/chat/completions`,
    { messages: [{ role: "user", content: query }] },
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function findTargetInstance(instances: AiSearchInstance[], identifier: string): string {
  const match = instances.find(
    (inst) => inst.id === identifier || inst.name.toLowerCase() === identifier.toLowerCase(),
  );
  if (!match) {
    throw new Error(`No AiSearch instance found matching identifier: ${sanitizeForError(identifier)}`);
  }
  return match.id;
}

function deriveStatusLabel(status: string): string {
  if (status === "active") return "Healthy";
  if (status === "inactive") return "Inactive";
  if (status === "error") return "Error";
  return "Unknown";
}

function extractInstanceConfig(result: AiSearchInstanceDetailResponse["result"]): InstanceConfig {
  return {
    id: result.id,
    name: result.name,
    status: deriveStatusLabel(result.status),
    embedding_model: result.config?.embedding_model ?? "unknown",
    dimensions: result.config?.dimensions ?? null,
    created: result.created,
    modified: result.modified,
  };
}

function processJobs(
  jobs: AiSearchJobsResponse["result"],
): { recentJobs: Record<string, string>[]; jobSummary: JobSummary } {
  const sorted = [...jobs].sort(
    (a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime(),
  );
  const recentJobs: Record<string, string>[] = sorted.map((job) => ({
    "Job ID": job.id,
    "Type": job.type,
    "Status": job.status,
    "Created": job.created,
    "Modified": job.modified,
    "Error": job.error ?? "—",
  }));
  const jobSummary: JobSummary = {
    total: sorted.length,
    completed: sorted.filter((j) => j.status === "complete").length,
    running: sorted.filter((j) => j.status === "running").length,
    failed: sorted.filter((j) => j.status === "error").length,
  };
  return { recentJobs, jobSummary };
}

function formatIndexSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function extractIndexStats(result: AiSearchStatsResponse["result"]): IndexStats | null {
  if (result === null) return null;
  const bytes = result.index_size ?? 0;
  return {
    document_count: result.document_count ?? 0,
    index_size_bytes: bytes,
    index_size_human: formatIndexSize(bytes),
    last_updated: result.last_updated ?? null,
  };
}

function extractSearchResults(result: AiSearchSearchResponse["result"]): SearchResults {
  if (!result || !result.data || result.data.length === 0) {
    return { count: result?.count ?? 0, items: [] };
  }
  const sorted = [...result.data].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const items = sorted.map((d, i) => ({
    rank: i + 1,
    id: d.id,
    score: typeof d.score === "number" ? d.score.toFixed(4) : "N/A",
    title: d.metadata?.title ?? "untitled",
    source: d.metadata?.source ?? "unknown",
    content_preview: d.content.substring(0, 200) + (d.content.length > 200 ? "..." : ""),
  }));
  return { count: result.count ?? items.length, items };
}

function extractChatQuality(result: AiSearchChatResponse["result"]): ChatQuality | null {
  if (result === null) return null;
  const citations = (result.citations ?? []).slice(0, 5).map((c) => ({
    id: c.id,
    score: typeof c.score === "number" ? c.score.toFixed(4) : "N/A",
    source: c.source,
  }));
  return {
    answer: result.choices?.[0]?.message?.content ?? "",
    finish_reason: result.choices?.[0]?.finish_reason ?? "unknown",
    citations_count: result.citations?.length ?? 0,
    citations,
    token_usage: result.usage
      ? { prompt: result.usage.prompt_tokens, completion: result.usage.completion_tokens, total: result.usage.total_tokens }
      : null,
  };
}

function computeOverallHealth(config: InstanceConfig, summary: JobSummary, searchCount: number): string {
  if (config.status === "Healthy" && summary.failed === 0 && searchCount > 0) return "HEALTHY";
  if (config.status === "Healthy" && (summary.failed > 0 || summary.running > 0 || searchCount === 0)) return "DEGRADED";
  return "UNHEALTHY";
}

// ─── Output helpers ──────────────────────────────────────────────

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `### ${title}\n${lines}`;
}

function buildOutputSections(
  instanceConfig: InstanceConfig,
  recentJobs: Record<string, string>[],
  indexStats: IndexStats | null,
  searchResults: SearchResults,
  chatQuality: ChatQuality | null,
  overallHealth: string,
): { sectionsStr: string; shownJobs: Record<string, string>[] } {
  const sections: string[] = [];

  sections.push(buildKvSection("Deployment Health Summary", {
    "Overall Health": overallHealth,
    Instance: instanceConfig.name,
    Status: instanceConfig.status,
  }));

  sections.push(buildKvSection("Instance Configuration", {
    ID: instanceConfig.id,
    Name: instanceConfig.name,
    Status: instanceConfig.status,
    "Embedding Model": instanceConfig.embedding_model,
    Dimensions: instanceConfig.dimensions !== null ? String(instanceConfig.dimensions) : "N/A",
    Created: instanceConfig.created,
    Modified: instanceConfig.modified,
  }));

  const jobHeaders = ["Job ID", "Type", "Status", "Created", "Modified", "Error"];
  const maxJobRows = getMaxResults("concise");
  const shownJobs = recentJobs.slice(0, maxJobRows);
  const jobCsv = formatCSV(jobHeaders, shownJobs);
  sections.push(`### Indexing Jobs\n${jobCsv}`);

  if (indexStats !== null) {
    sections.push(buildKvSection("Index Statistics", {
      "Document Count": String(indexStats.document_count),
      "Index Size": indexStats.index_size_human,
      "Last Updated": indexStats.last_updated ?? "N/A",
    }));
  } else {
    sections.push("### Index Statistics\n(unavailable)");
  }

  if (searchResults.items.length > 0) {
    const srHeaders = ["Rank", "Score", "Title", "Source", "Content Preview"];
    const maxSrRows = getMaxResults("concise");
    const shownSr: Record<string, string>[] = searchResults.items.slice(0, maxSrRows).map((item) => ({
      "Rank": String(item.rank),
      "Score": item.score,
      "Title": item.title,
      "Source": item.source,
      "Content Preview": item.content_preview,
    }));
    const srCsv = formatCSV(srHeaders, shownSr);
    sections.push(`### Search Quality Results\n${srCsv}`);
  } else {
    sections.push("### Search Quality Results\n(unavailable or no results)");
  }

  if (chatQuality !== null) {
    const chatLines = [
      `Answer: ${chatQuality.answer}`,
      `Finish Reason: ${chatQuality.finish_reason}`,
      `Citations: ${chatQuality.citations_count}`,
      chatQuality.token_usage ? `Tokens Used: ${chatQuality.token_usage.total}` : "",
    ].filter(Boolean);
    sections.push(`### Chat Completion Quality\n${chatLines.join("\n")}`);
  } else {
    sections.push("### Chat Completion Quality\n(unavailable)");
  }

  return { sectionsStr: sections.join("\n\n"), shownJobs };
}

// ─── Handler ─────────────────────────────────────────────────────

export const ragDeploymentMonitorHandler = async (
  params: RagDeploymentMonitorParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // ── Step 1: c1 — list instances (CRITICAL) ──────────────────
  const instancesResp = await fetchInstances(ctx, params.account_id);
  const instances = instancesResp.result;

  if (!instances || instances.length === 0) {
    throw noDataError("AiSearch", "no instances found in account");
  }

  // ── t1: Identify target instance ────────────────────────────
  const targetId = findTargetInstance(instances, params.instance_identifier);

  // ── Step 2: c2, c3, c4 in parallel (all need targetId) ──────
  const [r2, r3, r4] = await Promise.allSettled([
    fetchInstanceDetail(ctx, params.account_id, targetId),
    fetchInstanceJobs(ctx, params.account_id, targetId, params.max_jobs),
    fetchInstanceStats(ctx, params.account_id, targetId),
  ]);

  if (r2.status === "rejected") throw noDataError("AiSearch", "instance detail fetch failed");
  if (r3.status === "rejected") throw noDataError("AiSearch", "instance jobs fetch failed");

  const instanceConfig = extractInstanceConfig(r2.value.result);
  const { recentJobs, jobSummary } = processJobs(r3.value.result);
  const indexStats = r4.status === "fulfilled" ? extractIndexStats(r4.value.result) : null;

  const degraded: string[] = [];
  if (r4.status === "rejected") degraded.push("IndexStats");

  // ── Step 3: c5 — search (ENRICHMENT, after c3) ──────────────
  const [r5] = await Promise.allSettled([
    fetchSearchResults(ctx, params.account_id, targetId, params.test_query),
  ]);
  const searchResults = r5.status === "fulfilled"
    ? extractSearchResults(r5.value.result)
    : { count: 0, items: [] };
  if (r5.status === "rejected") degraded.push("Search");

  // ── Step 4: c6 — chat completion (ENRICHMENT, after c5) ─────
  const [r6] = await Promise.allSettled([
    fetchChatCompletion(ctx, params.account_id, targetId, params.test_query),
  ]);
  const chatQuality = r6.status === "fulfilled" ? extractChatQuality(r6.value.result) : null;
  if (r6.status === "rejected") degraded.push("Chat");

  // ── t7: Compute overall health ───────────────────────────────
  const overallHealth = computeOverallHealth(instanceConfig, jobSummary, searchResults.count);

  // ── Step 5: Format output ────────────────────────────────────
  const { sectionsStr, shownJobs } = buildOutputSections(
    instanceConfig, recentJobs, indexStats, searchResults, chatQuality, overallHealth,
  );

  const contextLine = `RAG deployment health for instance '${params.instance_identifier}' in account ${params.account_id} — overall status: ${overallHealth}`;
  const content = `${contextLine}\n\n${sectionsStr}`;

  const budget = getTokenBudget("concise", ctx.env);
  const totalItems = recentJobs.length + searchResults.items.length;
  const shownItems = shownJobs.length + Math.min(searchResults.items.length, getMaxResults("concise"));
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // ── Step 6: Hints ────────────────────────────────────────────
  const hints: string[] = [
    "Job status values: 'running' = indexing in progress, 'complete' = indexing finished, 'error' = indexing failed",
    "Search score is a cosine similarity value between 0.0 and 1.0; scores above 0.7 indicate strong relevance",
    "Stats document_count reflects only successfully indexed documents currently searchable in the instance",
  ];

  if (jobSummary.running > 0) {
    hints.push(`${jobSummary.running} indexing job(s) currently running — document counts may be incomplete until indexing finishes`);
  }
  if (jobSummary.failed > 0) {
    hints.push(`${jobSummary.failed} indexing job(s) failed — check job error messages to diagnose document ingestion issues`);
  }
  if (searchResults.count === 0) {
    hints.push("Test search query returned 0 results — index may be empty or still indexing, or the query may not match any indexed content");
  }
  if (instanceConfig.status !== "Healthy") {
    hints.push(`Instance status is '${instanceConfig.status}' — instance may not be ready to serve search queries`);
  }
  if (chatQuality !== null && chatQuality.citations_count === 0) {
    hints.push("Chat completion returned no citations — retrieval augmentation may not be functioning; verify index has searchable content");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
