import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { SearchRelevanceDiagnosisInput } from "./schema.js";
import type {
  SearchRelevanceDiagnosisParams,
  AiSearchResponse,
  AiSearchStatsResponse,
  VectorizeQueryResponse,
  VectorizeMetadataListResponse,
  VectorizeIndexListResponse,
  MetadataIndexItem,
  VectorizeIndexItem,
  DiagnosisIssue,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

void SearchRelevanceDiagnosisInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAiSearchResults(
  ctx: ToolContext<CloudflareClient>,
  params: SearchRelevanceDiagnosisParams,
): Promise<CloudflareResponse<AiSearchResponse["result"]>> {
  const body = { query: params.queries[0], top_k: params.top_k };
  return ctx.provider.post<AiSearchResponse["result"]>(
    `/accounts/${params.account_id}/ai-search/instances/${params.instance_id}/search`,
    body,
  );
}

async function fetchAiSearchStats(
  ctx: ToolContext<CloudflareClient>,
  params: SearchRelevanceDiagnosisParams,
): Promise<CloudflareResponse<AiSearchStatsResponse["result"]>> {
  return ctx.provider.get<AiSearchStatsResponse["result"]>(
    `/accounts/${params.account_id}/ai-search/instances/${params.instance_id}/stats`,
  );
}

async function fetchVectorizeQuery(
  ctx: ToolContext<CloudflareClient>,
  params: SearchRelevanceDiagnosisParams,
): Promise<CloudflareResponse<VectorizeQueryResponse["result"]>> {
  const body = {
    text: params.queries[0],
    topK: params.top_k,
    returnValues: false,
    returnMetadata: params.return_metadata ? "all" : "none",
  };
  return ctx.provider.post<VectorizeQueryResponse["result"]>(
    `/accounts/${params.account_id}/vectorize/v2/indexes/${params.index_name}/query`,
    body,
  );
}

async function fetchVectorizeMetadataList(
  ctx: ToolContext<CloudflareClient>,
  params: SearchRelevanceDiagnosisParams,
): Promise<CloudflareResponse<MetadataIndexItem[]>> {
  return ctx.provider.get<MetadataIndexItem[]>(
    `/accounts/${params.account_id}/vectorize/v2/indexes/${params.index_name}/metadata_index/list`,
  );
}

async function fetchVectorizeIndexList(
  ctx: ToolContext<CloudflareClient>,
  params: SearchRelevanceDiagnosisParams,
): Promise<CloudflareResponse<VectorizeIndexItem[]>> {
  return ctx.provider.get<VectorizeIndexItem[]>(
    `/accounts/${params.account_id}/vectorize/v2/indexes`,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeSimilarityMetrics(
  matches: Array<{ score: number }>,
  threshold: number,
): { minScore: number; maxScore: number; avgScore: number; belowThresholdCount: number; totalMatches: number } {
  if (matches.length === 0) {
    return { minScore: 0, maxScore: 0, avgScore: 0, belowThresholdCount: 0, totalMatches: 0 };
  }
  const scores = matches.map((m) => m.score);
  const minScore = Math.min(...scores);
  const maxScore = Math.max(...scores);
  const avgScore = scores.reduce((sum, s) => sum + s, 0) / scores.length;
  const belowThresholdCount = matches.filter((m) => m.score < threshold).length;
  return { minScore, maxScore, avgScore, belowThresholdCount, totalMatches: matches.length };
}

function buildRootCauseDiagnosis(
  coverageEmpty: boolean,
  similarityAvg: number,
  similarityAvailable: boolean,
  threshold: number,
  coverageGap: boolean,
  vectorsCount: number | null,
  numIndexedChunks: number,
  hasMetadataIndexes: boolean,
  topScore: number,
  accountId: string,
  indexName: string,
): DiagnosisIssue[] {
  const issues: DiagnosisIssue[] = [];

  if (coverageEmpty) {
    issues.push({
      issue: "Empty document store",
      severity: "CRITICAL",
      detected: true,
      detail: "AiSearch instance has zero indexed documents (num_documents: 0)",
      remediation: "Ingest source documents into AiSearch instance before diagnosing relevance",
    });
  }

  if (similarityAvailable && similarityAvg < threshold) {
    issues.push({
      issue: "Low embedding similarity scores",
      severity: "HIGH",
      detected: true,
      detail: `Average vector similarity ${similarityAvg.toFixed(3)} is below threshold ${threshold}`,
      remediation: "Review embedding model selection and reduce document chunk size for higher precision",
    });
  }

  if (coverageGap) {
    issues.push({
      issue: "Indexing coverage gap",
      severity: "HIGH",
      detected: true,
      detail: `VectorizeIndex has ${vectorsCount} vectors but AiSearch reports ${numIndexedChunks} indexed chunks (>10% gap)`,
      remediation: "Trigger re-indexing job on AiSearch instance to sync VectorizeIndex with the document store",
    });
  }

  if (!hasMetadataIndexes) {
    issues.push({
      issue: "No metadata indexes configured",
      severity: "MEDIUM",
      detected: true,
      detail: "Zero metadata indexes on VectorizeIndex; filter-based retrieval precision is unavailable",
      remediation: `Create metadata indexes via POST /accounts/${accountId}/vectorize/v2/indexes/${indexName}/metadata_index/create`,
    });
  }

  if (topScore < threshold) {
    issues.push({
      issue: "Initial query below relevance threshold",
      severity: "HIGH",
      detected: true,
      detail: `Top AiSearch result scored ${topScore.toFixed(3)}, below threshold ${threshold}`,
      remediation: "Rewrite queries to use domain-specific terminology matching indexed document language",
    });
  }

  return issues;
}

// ─── Handler ─────────────────────────────────────────────────────

export const searchRelevanceDiagnosisHandler = async (
  params: SearchRelevanceDiagnosisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // ── Step 1: Fetch data (parallel) ───────────────────────────
  const [r1, r2, r3, r4, r5] = await Promise.allSettled([
    fetchAiSearchResults(ctx, params),
    fetchAiSearchStats(ctx, params),
    fetchVectorizeQuery(ctx, params),
    fetchVectorizeMetadataList(ctx, params),
    fetchVectorizeIndexList(ctx, params),
  ]);

  // CRITICAL calls must succeed
  if (r1.status === "rejected") throw noDataError("AiSearch", "search results fetch failed");
  if (r2.status === "rejected") throw noDataError("AiSearch", "instance stats fetch failed");

  const searchResult = r1.value.result;
  const statsResult = r2.value.result;

  const vectorizeMatches =
    r3.status === "fulfilled"
      ? (r3.value.result?.matches?.matches ?? [])
      : [];

  const metadataList: MetadataIndexItem[] =
    r4.status === "fulfilled" ? (r4.value.result ?? []) : [];

  const indexList: VectorizeIndexItem[] =
    r5.status === "fulfilled" ? (r5.value.result ?? []) : [];

  // ── Step 2: Transform ───────────────────────────────────────

  // t1: Initial results
  const initialData = searchResult?.data ?? [];
  const topScore = initialData[0]?.score ?? 0;
  const initialTotal = searchResult?.total ?? 0;
  const meetsThreshold = topScore >= params.relevance_threshold;

  // t2: Instance stats
  const numDocuments = statsResult?.num_documents ?? 0;
  const numIndexedChunks = statsResult?.num_indexed_chunks ?? 0;
  const embeddingModel = statsResult?.embedding_model ?? "";
  const instanceStatus = statsResult?.status ?? "";
  const coverageEmpty = numDocuments === 0;

  // t3: Similarity metrics
  const similarityAvailable = r3.status === "fulfilled";
  const sim = computeSimilarityMetrics(vectorizeMatches, params.relevance_threshold);

  // t4: Metadata indexes
  const metadataCount = metadataList.length;
  const hasMetadataIndexes = metadataCount > 0;
  const propertyNames = metadataList.map((i) => i.propertyName);

  // t5: Index config
  const matchedIndex = indexList.find((i) => i.name === params.index_name) ?? null;
  const dimensions = matchedIndex?.dimensions ?? null;
  const metric = matchedIndex?.metric ?? null;
  const vectorsCount = matchedIndex?.vectorsCount ?? null;
  const createdOn = matchedIndex?.created_on ?? null;
  const indexNotFound = matchedIndex === null;
  const coverageGap =
    !indexNotFound &&
    vectorsCount !== null &&
    numIndexedChunks > 0 &&
    vectorsCount < numIndexedChunks * 0.9;

  // c6: Re-test (sequential, depends on c1/c2/c3)
  let retestTopScore = 0;
  const retestResp = await fetchAiSearchResults(ctx, params).catch(() => null);
  if (retestResp) {
    retestTopScore = retestResp.result?.data?.[0]?.score ?? 0;
  }
  const scoreDelta = retestTopScore - topScore;
  const retestStatus =
    scoreDelta > 0.01 ? "IMPROVED" : scoreDelta < -0.01 ? "DEGRADED" : "UNCHANGED";

  // t7: Root cause diagnosis
  const issues = buildRootCauseDiagnosis(
    coverageEmpty,
    sim.avgScore,
    similarityAvailable,
    params.relevance_threshold,
    coverageGap,
    vectorsCount,
    numIndexedChunks,
    hasMetadataIndexes,
    topScore,
    params.account_id,
    params.index_name,
  );

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);

  // Section 1: Initial Query Results (TABLE)
  const initialRows: Record<string, string>[] = [
    {
      "Query": params.queries[0] ?? "",
      "Top Result ID": initialData[0]?.id ?? "—",
      "Top Score": topScore.toFixed(3),
      "Total Results": String(initialTotal),
      "Meets Threshold": meetsThreshold ? "Yes" : "No",
    },
  ];
  const initialCsv = formatCSV(
    ["Query", "Top Result ID", "Top Score", "Total Results", "Meets Threshold"],
    initialRows,
  );

  // Section 2: Instance Statistics (KV_PAIRS)
  const statsKv = [
    `Num Documents: ${numDocuments}`,
    `Num Indexed Chunks: ${numIndexedChunks}`,
    `Embedding Model: ${embeddingModel}`,
    `Status: ${instanceStatus}`,
  ].join("\n");

  // Section 3: Embedding Similarity Analysis (TABLE)
  const simRows: Record<string, string>[] = [
    {
      "Min Score": sim.minScore.toFixed(3),
      "Max Score": sim.maxScore.toFixed(3),
      "Avg Score": sim.avgScore.toFixed(3),
      "Below Threshold Count": String(sim.belowThresholdCount),
      "Total Matches": String(sim.totalMatches),
    },
  ];
  const simCsv = formatCSV(
    ["Min Score", "Max Score", "Avg Score", "Below Threshold Count", "Total Matches"],
    simRows,
  );

  // Section 4: Metadata Index Coverage (LIST)
  const metaList =
    hasMetadataIndexes
      ? propertyNames.map((p) => `- ${p}`).join("\n")
      : "- (no metadata indexes configured)";

  // Section 5: Index Configuration (KV_PAIRS)
  const indexKv = indexNotFound
    ? `Index: ${params.index_name} (not found in account index list)`
    : [
        `Dimensions: ${dimensions ?? "—"}`,
        `Metric: ${metric ?? "—"}`,
        `Vectors Count: ${vectorsCount ?? "—"}`,
        `Created On: ${createdOn ?? "—"}`,
        `Coverage Gap: ${coverageGap ? "Yes" : "No"}`,
      ].join("\n");

  // Section 6: Re-test Validation (TABLE)
  const retestRows: Record<string, string>[] = [
    {
      "Query": params.queries[0] ?? "",
      "Initial Score": topScore.toFixed(3),
      "Re-test Score": retestTopScore.toFixed(3),
      "Delta": Number(scoreDelta.toFixed(4)) >= 0 ? `+${scoreDelta.toFixed(4)}` : scoreDelta.toFixed(4),
      "Status": retestStatus,
    },
  ];
  const retestCsv = formatCSV(
    ["Query", "Initial Score", "Re-test Score", "Delta", "Status"],
    retestRows,
  );

  // Section 7: Root Cause Diagnosis (LIST)
  const diagList =
    issues.length > 0
      ? issues
          .map(
            (i) =>
              `- [${i.severity}] ${i.issue}\n  Detail: ${i.detail}\n  Remediation: ${i.remediation}`,
          )
          .join("\n\n")
      : "- No issues detected";

  const contextLine = `Diagnosing search relevance for AiSearch instance ${params.instance_id} with VectorizeIndex ${params.index_name} across ${params.queries.length} failing queries (threshold: ${params.relevance_threshold})`;

  const content = [
    contextLine,
    "",
    "## Initial Query Results",
    initialCsv,
    "",
    "## Instance Statistics",
    statsKv,
    "",
    "## Embedding Similarity Analysis",
    simCsv,
    "",
    "## Metadata Index Coverage",
    metaList,
    "",
    "## Index Configuration",
    indexKv,
    "",
    "## Re-test Validation",
    retestCsv,
    "",
    "## Root Cause Diagnosis",
    diagList,
  ].join("\n");

  const totalItems = issues.length + 1;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, totalItems, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Similarity scores range from 0 to 1; scores below 0.5 typically indicate embedding quality or document coverage issues.",
    "VectorizeIndex vector count should match or exceed AiSearch indexed chunk count; a gap of more than 10% indicates incomplete indexing.",
    "Metadata indexes enable filtered retrieval; zero metadata indexes means all queries are unfiltered similarity searches only.",
  ];

  if (similarityAvailable && sim.avgScore < params.relevance_threshold) {
    hints.push(
      `Average similarity score ${sim.avgScore.toFixed(3)} is below the target threshold ${params.relevance_threshold}. Consider updating the embedding model or reducing document chunk size in the AiSearch instance configuration.`,
    );
  }
  if (metadataCount === 0) {
    hints.push(
      `No metadata indexes found for index ${params.index_name}. Adding metadata indexes enables filtered retrieval and can significantly improve precision for structured queries.`,
    );
  }
  if (coverageGap && vectorsCount !== null) {
    hints.push(
      `VectorizeIndex has ${vectorsCount} vectors but AiSearch reports ${numIndexedChunks} indexed chunks. Re-trigger the indexing job to sync both stores.`,
    );
  }
  if (coverageEmpty) {
    hints.push(
      `AiSearch instance ${params.instance_id} has no indexed documents. Ingest documents before diagnosing relevance — search results will be empty regardless of query quality.`,
    );
  }
  if (retestStatus === "IMPROVED") {
    hints.push(
      `Re-test score (${retestTopScore.toFixed(3)}) improved over initial score (${topScore.toFixed(3)}). Score variance across sequential calls may indicate non-deterministic ranking — consider running a full re-index for stable results.`,
    );
  }

  return { content: trimmed, hints, pagination };
};
