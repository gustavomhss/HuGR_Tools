import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { EmbeddingReadinessCheckInput } from "./schema.js";
import type {
  EmbeddingReadinessCheckParams,
  WorkersAiModel,
  VectorizeIndexItem,
  IndexInfoResult,
  QueryMatch,
  ModelCompatibility,
  IndexStats,
  SimilarityValidation,
  ReadinessReport,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchWorkersAiModels(
  ctx: ToolContext<CloudflareClient>,
  params: EmbeddingReadinessCheckParams,
): Promise<CloudflareResponse<WorkersAiModel[]>> {
  const path = `/accounts/${params.account_id}/ai/models/search`;
  const queryParams: Record<string, string> = { task: params.task_type };
  return ctx.provider.get<WorkersAiModel[]>(path, queryParams);
}

async function fetchVectorizeIndexes(
  ctx: ToolContext<CloudflareClient>,
  params: EmbeddingReadinessCheckParams,
): Promise<CloudflareResponse<VectorizeIndexItem[]>> {
  const path = `/accounts/${params.account_id}/vectorize/v2/indexes`;
  return ctx.provider.get<VectorizeIndexItem[]>(path);
}

async function fetchIndexInfo(
  ctx: ToolContext<CloudflareClient>,
  params: EmbeddingReadinessCheckParams,
): Promise<CloudflareResponse<IndexInfoResult>> {
  const path = `/accounts/${params.account_id}/vectorize/v2/indexes/${params.index_name}/info`;
  return ctx.provider.get<IndexInfoResult>(path);
}

async function fetchSimilarityQuery(
  ctx: ToolContext<CloudflareClient>,
  params: EmbeddingReadinessCheckParams,
): Promise<CloudflareResponse<{ count: number; matches: QueryMatch[] }>> {
  const path = `/accounts/${params.account_id}/vectorize/v2/indexes/${params.index_name}/query`;
  const body: Record<string, unknown> = {
    vector: params.test_query_vector,
    top_k: params.top_k,
    return_metadata: "all",
    return_values: false,
  };
  return ctx.provider.post<{ count: number; matches: QueryMatch[] }>(path, body);
}

// ─── Transform helpers ────────────────────────────────────────────

function extractEmbeddingModels(
  raw: WorkersAiModel[],
): Array<{ name: string; output_dimensions: number }> {
  return raw
    .filter(m => m.properties.output_dimensions != null && m.properties.output_dimensions !== 0)
    .map(m => ({ name: m.name, output_dimensions: m.properties.output_dimensions as number }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function extractIndexInventory(raw: VectorizeIndexItem[]): Array<{ name: string; dimensions: number; metric: string; created_on: string }> {
  return raw
    .map(i => ({ name: i.name, dimensions: i.config.dimensions, metric: i.config.metric, created_on: i.created_on }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function extractIndexStats(raw: IndexInfoResult): IndexStats {
  return {
    vectorsCount: raw.vectorsCount,
    processedUpToDatetime: raw.processedUpToDatetime ?? "N/A",
    readinessStatus: raw.vectorsCount > 0 ? "POPULATED" : "EMPTY",
  };
}

const COMPAT_ORDER: Record<string, number> = { COMPATIBLE: 0, INCOMPATIBLE: 1, UNKNOWN: 2 };

function computeModelCompatibility(
  models: Array<{ name: string; output_dimensions: number }>,
  targetDimensions: number | null,
): ModelCompatibility[] {
  return models
    .map(m => {
      const compatibility: "COMPATIBLE" | "INCOMPATIBLE" | "UNKNOWN" =
        targetDimensions === null
          ? "UNKNOWN"
          : m.output_dimensions === targetDimensions
          ? "COMPATIBLE"
          : "INCOMPATIBLE";
      return { name: m.name, output_dimensions: m.output_dimensions, compatibility };
    })
    .sort((a, b) => (COMPAT_ORDER[a.compatibility] ?? 2) - (COMPAT_ORDER[b.compatibility] ?? 2));
}

function computeSimilarityValidation(
  result: { count: number; matches: QueryMatch[] } | null,
): SimilarityValidation | null {
  if (!result) return null;
  const topScore = result.matches[0]?.score ?? 0;
  const quality: "HIGH" | "MEDIUM" | "LOW" =
    topScore >= 0.8 ? "HIGH" : topScore >= 0.5 ? "MEDIUM" : "LOW";
  return {
    matchCount: result.count,
    matches: result.matches.map(m => ({ id: m.id, score: parseFloat(m.score.toFixed(4)) })),
    topScore,
    quality,
  };
}

function deriveOverallStatus(
  stats: IndexStats,
  compatibleModelCount: number,
): ReadinessReport["overallStatus"] {
  if (stats.vectorsCount === 0) return "NOT_READY_EMPTY_INDEX";
  if (compatibleModelCount === 0) return "NOT_READY_NO_COMPATIBLE_MODEL";
  return "READY";
}

// ─── Output builder ───────────────────────────────────────────────

function buildContent(report: ReadinessReport, params: EmbeddingReadinessCheckParams): string {
  const ctxLine = `Embedding pipeline readiness for '${params.index_name}' | ${report.compatibleModelCount} compatible models | ${report.indexStats.vectorsCount} vectors indexed | status: ${report.overallStatus}`;

  const modelRows: Record<string, string>[] = report.models.map(m => ({
    "Model": m.name,
    "Output Dimensions": String(m.output_dimensions ?? "N/A"),
    "Compatibility": m.compatibility,
  }));
  const modelCsv = formatCSV(["Model", "Output Dimensions", "Compatibility"], modelRows);

  const indexRows: Record<string, string>[] = report.indexInventory.map(i => ({
    "Index Name": i.name,
    "Dimensions": String(i.dimensions),
    "Metric": i.metric,
    "Created": i.created_on,
  }));
  const indexCsv = formatCSV(["Index Name", "Dimensions", "Metric", "Created"], indexRows);

  const statsLines = [
    `Vectors Count: ${report.indexStats.vectorsCount}`,
    `Processed Up To: ${report.indexStats.processedUpToDatetime}`,
    `Readiness Status: ${report.indexStats.readinessStatus}`,
  ].join("\n");

  let similaritySection = "(no test query provided)";
  if (report.similarityValidation) {
    const sv = report.similarityValidation;
    const simRows: Record<string, string>[] = sv.matches.map(m => ({ "Vector ID": m.id, "Score": String(m.score) }));
    const simCsv = formatCSV(["Vector ID", "Score"], simRows);
    similaritySection = `${simCsv}\nQuality: ${sv.quality} (top score: ${sv.topScore})`;
  }

  const statusLines = [
    `Overall Status: ${report.overallStatus}`,
    `Compatible Models: ${report.compatibleModelCount}`,
  ].join("\n");

  return [
    ctxLine, "",
    "## Compatible Embedding Models", modelCsv, "",
    "## Vector Index Inventory", indexCsv, "",
    "## Index Readiness Stats", statsLines, "",
    "## Similarity Validation", similaritySection, "",
    "## Overall Pipeline Status", statusLines,
  ].join("\n");
}

// ─── Hints builder ────────────────────────────────────────────────

function buildHints(report: ReadinessReport, params: EmbeddingReadinessCheckParams): string[] {
  const hints: string[] = [
    "Vectorize index dimensions must exactly match the output_dimensions of the embedding model used for ingestion — any mismatch causes vector upsert errors.",
    "Workers AI embedding models return float32 dense vectors. Confirm your Vectorize index metric (cosine, euclidean, or dot-product) matches your intended retrieval strategy.",
    "An EMPTY index (0 vectors) is expected before ingestion. Run your Worker-based ingestion pipeline before re-running this readiness check to verify population.",
  ];
  if (report.overallStatus === "NOT_READY_EMPTY_INDEX") {
    hints.push(`Index '${params.index_name}' has 0 vectors. Ingestion pipeline must be executed before retrieval quality can be validated.`);
  }
  if (report.overallStatus === "NOT_READY_NO_COMPATIBLE_MODEL") {
    hints.push(`No Workers AI embedding model with dimensions matching '${params.index_name}' was found. Verify the task_type filter or check the index dimension configuration.`);
  }
  if (report.similarityValidation?.quality === "LOW") {
    hints.push("Similarity search top score is below 0.5 — check that ingested vectors were generated by the same embedding model used for the test query vector.");
  }
  if (report.similarityValidation?.quality === "HIGH") {
    hints.push(`Similarity validation passed with HIGH quality (top score >= 0.8). Index '${params.index_name}' is ready for production retrieval.`);
  }
  if (report.compatibleModelCount === 0) {
    hints.push(`No compatible embedding models found for task type '${params.task_type}'. Try broadening the task_type filter or verify the index dimension configuration.`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

void EmbeddingReadinessCheckInput;

export const embeddingReadinessCheckHandler = async (
  params: EmbeddingReadinessCheckParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch c1, c2, c3 in parallel (c4 depends_on c3, called later)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchWorkersAiModels(ctx, params),
    fetchVectorizeIndexes(ctx, params),
    fetchIndexInfo(ctx, params),
  ]);

  if (r3.status === "rejected") throw noDataError("VectorizeIndex", `index ${params.index_name}`);

  const degraded: string[] = [];
  if (r1.status === "rejected") degraded.push("WorkersAi");
  if (r2.status === "rejected") degraded.push("VectorizeIndex listing");

  const modelsResponse = r1.status === "fulfilled" ? r1.value : { result: [] as WorkersAiModel[] };
  const indexesResponse = r2.status === "fulfilled" ? r2.value : { result: [] as VectorizeIndexItem[] };
  const statsResponse = r3.value;

  // Step 2: Fetch c4 (OPTIONAL, depends_on c3)
  let queryResult: { count: number; matches: QueryMatch[] } | null = null;
  if (params.test_query_vector && params.test_query_vector.length > 0) {
    try {
      const qr = await fetchSimilarityQuery(ctx, params);
      queryResult = qr.result;
    } catch (_e) {
      // OPTIONAL — skip on failure
    }
  }

  // Steps t1-t3: Extract data
  const embeddingModels = extractEmbeddingModels(modelsResponse.result);
  const indexInventory = extractIndexInventory(indexesResponse.result);
  const indexStats = extractIndexStats(statsResponse.result);

  // Step t4: Compute model compatibility
  const targetIndex = indexesResponse.result.find(i => i.name === params.index_name);
  const targetDimensions = targetIndex?.config.dimensions ?? null;
  const modelCompatibility = computeModelCompatibility(embeddingModels, targetDimensions);

  // Step t5: Compute similarity validation
  const similarityValidation = computeSimilarityValidation(queryResult);

  // Step t6: Assemble readiness report
  const compatibleModelCount = modelCompatibility.filter(m => m.compatibility === "COMPATIBLE").length;
  const overallStatus = deriveOverallStatus(indexStats, compatibleModelCount);

  const report: ReadinessReport = {
    models: modelCompatibility,
    indexInventory,
    indexStats,
    similarityValidation,
    compatibleModelCount,
    overallStatus,
  };

  // Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const rawContent = buildContent(report, params);
  const total = report.models.length + report.indexInventory.length;
  const { content, pagination } = enforceTokenBudget(rawContent, budget, total, total, 0);

  // Build hints
  const hints = buildHints(report, params);
  if (degraded.length > 0) hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);

  return { content, hints, pagination };
};
