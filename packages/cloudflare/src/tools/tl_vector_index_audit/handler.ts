import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type { VectorIndexAuditParams } from "./types.js";
import type {
  VectorizeIndexRaw,
  VectorizeIndexListResponse,
  VectorizeIndexInfoResponse,
  AiSearchInstanceRaw,
  AiSearchListResponse,
  AiSearchDetailResponse,
  AiSearchInstanceDetail,
  IndexWithCategory,
  Summary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { VectorIndexAuditInput } from "./schema.js";

void VectorIndexAuditInput; // Suppress unused import warning — schema consumed by module registry

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchVectorizeIndexList(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<VectorizeIndexListResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${accountId}/vectorize/v2/indexes`, {},
  )) as unknown as VectorizeIndexListResponse;
}

async function fetchVectorizeIndexInfo(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  indexName: string,
): Promise<VectorizeIndexInfoResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${accountId}/vectorize/v2/indexes/${indexName}/info`,
    {},
  )) as unknown as VectorizeIndexInfoResponse;
}

async function fetchAiSearchList(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<AiSearchListResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${accountId}/ai-search/instances`, {},
  )) as unknown as AiSearchListResponse;
}

async function fetchAiSearchDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  instanceId: string,
): Promise<AiSearchDetailResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/${accountId}/ai-search/instances/${instanceId}`,
    {},
  )) as unknown as AiSearchDetailResponse;
}

// ─── Map builders ────────────────────────────────────────────────

function buildInfoMap(
  indexes: VectorizeIndexRaw[],
  results: PromiseSettledResult<VectorizeIndexInfoResponse>[],
): Map<string, { vectorsCount: number | null }> {
  const map = new Map<string, { vectorsCount: number | null }>();
  indexes.forEach((idx, i) => {
    const r = results[i];
    if (r && r.status === "fulfilled" && r.value.result) {
      map.set(idx.name, { vectorsCount: r.value.result.vectorsCount ?? null });
    } else {
      map.set(idx.name, { vectorsCount: null });
    }
  });
  return map;
}

function buildDetailMap(
  instances: AiSearchInstanceRaw[],
  results: PromiseSettledResult<AiSearchDetailResponse>[],
): Map<string, { vectorize_index_name: string | null; embedding_model: string | null }> {
  const map = new Map<string, { vectorize_index_name: string | null; embedding_model: string | null }>();
  instances.forEach((inst, i) => {
    const r = results[i];
    if (r && r.status === "fulfilled" && r.value.result) {
      const res = r.value.result;
      map.set(inst.id, {
        vectorize_index_name: res.vectorize_index_name ?? res.config?.vectorize_index_name ?? null,
        embedding_model: res.embedding_model ?? null,
      });
    } else {
      map.set(inst.id, { vectorize_index_name: null, embedding_model: null });
    }
  });
  return map;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeCategory(
  idx: VectorizeIndexRaw & { vectorsCount: number | null },
  aiSearch: AiSearchInstanceDetail[],
  threshold: number | null,
): IndexWithCategory {
  const referencedBy = aiSearch
    .filter(inst => inst.vectorize_index_name === idx.name)
    .map(inst => inst.name);
  let category: "active" | "deprecated" | "orphaned";
  if (referencedBy.length > 0) {
    category = "active";
  } else if (threshold !== null && idx.config.dimensions <= threshold) {
    category = "deprecated";
  } else {
    category = "orphaned";
  }
  return { ...idx, category, referencedBy };
}

function computeSummary(indexes: IndexWithCategory[]): Summary {
  return {
    totalCount: indexes.length,
    activeCount: indexes.filter(i => i.category === "active").length,
    deprecatedCount: indexes.filter(i => i.category === "deprecated").length,
    orphanedCount: indexes.filter(i => i.category === "orphaned").length,
    totalVectorsCount: indexes.reduce((sum, i) => sum + (i.vectorsCount ?? 0), 0),
    orphanedVectorsCount: indexes
      .filter(i => i.category === "orphaned")
      .reduce((sum, i) => sum + (i.vectorsCount ?? 0), 0),
  };
}

function sortIndexes(indexes: IndexWithCategory[]): IndexWithCategory[] {
  const ORDER = ["active", "deprecated", "orphaned"];
  return [...indexes].sort((a, b) => {
    const diff = ORDER.indexOf(a.category) - ORDER.indexOf(b.category);
    if (diff !== 0) return diff;
    return (b.vectorsCount ?? -1) - (a.vectorsCount ?? -1);
  });
}

function buildRecommendations(
  indexes: IndexWithCategory[],
  params: VectorIndexAuditParams,
): string[] {
  const recs: string[] = [];
  const orphaned = indexes.filter(i => i.category === "orphaned");
  if (orphaned.length > 0) {
    recs.push(
      `Delete ${orphaned.length} orphaned index(es) with no AiSearch references: ${orphaned.map(i => i.name).join(", ")}`,
    );
  }
  const deprecated = indexes.filter(i => i.category === "deprecated");
  if (deprecated.length > 0) {
    recs.push(
      `Migrate ${deprecated.length} deprecated index(es) (at or below ${params.deprecated_dimension_threshold} dimensions): ${deprecated.map(i => i.name).join(", ")}`,
    );
  }
  if (orphaned.length === 0 && deprecated.length === 0 && indexes.length > 0) {
    recs.push(`All ${indexes.length} index(es) are actively referenced by AiSearch instances`);
  }
  return recs;
}

function buildContent(
  shownIndexes: IndexWithCategory[],
  aiSearchWithDetail: AiSearchInstanceDetail[],
  indexesWithCategory: IndexWithCategory[],
  summary: Summary,
  params: VectorIndexAuditParams,
): string {
  const indexRows: Record<string, string>[] = shownIndexes.map(idx => ({
    "Name": idx.name,
    "Dimensions": String(idx.config.dimensions),
    "Metric": idx.config.metric,
    "Vector Count": idx.vectorsCount !== null ? String(idx.vectorsCount) : "N/A",
    "Category": idx.category,
    "Referenced By": idx.referencedBy.join(", "),
  }));
  const indexCsv = formatCSV(
    ["Name", "Dimensions", "Metric", "Vector Count", "Category", "Referenced By"],
    indexRows,
  );

  const bindingRows: Record<string, string>[] = aiSearchWithDetail
    .filter(inst => inst.vectorize_index_name !== null)
    .map(inst => ({
      "AiSearch Instance": inst.name,
      "Bound Index": inst.vectorize_index_name ?? "",
      "Embedding Model": inst.embedding_model ?? "",
    }));
  const bindingCsv = formatCSV(
    ["AiSearch Instance", "Bound Index", "Embedding Model"],
    bindingRows,
  );

  const recs = buildRecommendations(indexesWithCategory, params);
  const recSection = recs.length > 0 ? recs.map(r => `- ${r}`).join("\n") : "No action required.";

  const contextLine =
    `Auditing ${summary.totalCount} VectorizeIndex instances for account ${params.account_id}` +
    ` — ${summary.activeCount} active, ${summary.deprecatedCount} deprecated, ${summary.orphanedCount} orphaned`;

  return [
    contextLine,
    "",
    "## Index Inventory",
    indexCsv,
    "",
    "## AiSearch Binding Map",
    bindingCsv,
    "",
    "## Recommendations",
    recSection,
  ].join("\n");
}

function buildHints(summary: Summary, params: VectorIndexAuditParams): string[] {
  const hints: string[] = [
    "Index categories: active = referenced by at least one AiSearch instance; deprecated = no references and dimensions at or below deprecated_dimension_threshold; orphaned = no references and above threshold (or no threshold set)",
    "Vector counts are approximate and may lag real-time insertions by up to 60 seconds per Vectorize processing pipeline",
  ];
  if (summary.orphanedCount > 0) {
    hints.push(
      `${summary.orphanedCount} orphaned indexes detected with no AiSearch references — ` +
        `${summary.orphanedVectorsCount} vectors stored with no active consumers; safe to delete if no bindings exist outside AiSearch`,
    );
  }
  if (summary.deprecatedCount > 0) {
    hints.push(
      `${summary.deprecatedCount} indexes flagged as deprecated based on dimension threshold ` +
        `${params.deprecated_dimension_threshold} — review for migration to current embedding model or deletion`,
    );
  }
  if (summary.totalCount === 0) {
    hints.push(
      `No VectorizeIndex instances found in account ${params.account_id} — account may have no vector infrastructure deployed`,
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const vectorIndexAuditHandler = async (
  rawParams: VectorIndexAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as VectorIndexAuditParams;

  // Phase 1: parallel CRITICAL calls (c1, c3 — no dependencies)
  const [r1, r3] = await Promise.allSettled([
    fetchVectorizeIndexList(ctx, params.account_id),
    fetchAiSearchList(ctx, params.account_id),
  ]);
  if (r1.status === "rejected") throw r1.reason;
  if (r3.status === "rejected") throw r3.reason;

  const indexes = r1.value.result ?? [];
  const aiSearchInstances = r3.value.result ?? [];

  // Phase 2: parallel ENRICHMENT batches (c2 per-index, c4 per-instance)
  const [c2Settled, c4Settled] = await Promise.allSettled([
    Promise.allSettled(indexes.map(idx => fetchVectorizeIndexInfo(ctx, params.account_id, idx.name))),
    Promise.allSettled(aiSearchInstances.map(inst => fetchAiSearchDetail(ctx, params.account_id, inst.id))),
  ]);
  const infoResults: PromiseSettledResult<VectorizeIndexInfoResponse>[] =
    c2Settled.status === "fulfilled" ? c2Settled.value : [];
  const detailResults: PromiseSettledResult<AiSearchDetailResponse>[] =
    c4Settled.status === "fulfilled" ? c4Settled.value : [];

  // Transform: t1-t4 — enrich indexes and AiSearch instances
  const infoMap = buildInfoMap(indexes, infoResults);
  const detailMap = buildDetailMap(aiSearchInstances, detailResults);
  const indexesWithInfo = indexes.map(idx => ({
    ...idx,
    vectorsCount: infoMap.get(idx.name)?.vectorsCount ?? null,
  }));
  const aiSearchWithDetail: AiSearchInstanceDetail[] = aiSearchInstances.map(inst => ({
    ...inst,
    vectorize_index_name: detailMap.get(inst.id)?.vectorize_index_name ?? null,
    embedding_model: detailMap.get(inst.id)?.embedding_model ?? null,
  }));

  // t5: categorize; t6: summarize; t7: sort
  const indexesWithCategory = indexesWithInfo.map(idx =>
    computeCategory(idx, aiSearchWithDetail, params.deprecated_dimension_threshold ?? null),
  );
  const summary = computeSummary(indexesWithCategory);
  const sortedIndexes = sortIndexes(indexesWithCategory);

  // Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownIndexes = sortedIndexes.slice(0, maxResults);
  const content = buildContent(shownIndexes, aiSearchWithDetail, indexesWithCategory, summary, params);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, sortedIndexes.length, shownIndexes.length, 0);

  const hints = buildHints(summary, params);

  return { content: trimmed, hints, pagination };
};
