import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { DiscoverQueryValidatorInput } from "./schema.js";
import type { DiscoverQueryValidatorParams } from "./types.js";
import type {
  ProjectInfo,
  DiscoverQueryListItem,
  DiscoverQueryDetail,
  EnrichedQuery,
  ValidatedQuery,
  ValidationSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

const MAX_QUERIES_TO_VALIDATE = 10;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProjects(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
): Promise<ProjectInfo[]> {
  return ctx.provider.get<ProjectInfo[]>(
    `/organizations/${orgSlug}/projects/`,
    {},
  );
}

async function fetchSavedQueries(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
): Promise<DiscoverQueryListItem[]> {
  return ctx.provider.get<DiscoverQueryListItem[]>(
    `/organizations/${orgSlug}/discover/saved/`,
    {},
  );
}

async function fetchQueryDetail(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  queryId: string,
): Promise<DiscoverQueryDetail> {
  return ctx.provider.get<DiscoverQueryDetail>(
    `/organizations/${orgSlug}/discover/saved/${queryId}/`,
    {},
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function buildProjectsMap(projects: ProjectInfo[]): Map<string, ProjectInfo> {
  const map = new Map<string, ProjectInfo>();
  for (const p of projects) {
    map.set(String(p.id), p);
  }
  return map;
}

function filterQueries(
  queries: DiscoverQueryListItem[],
  projectsMap: Map<string, ProjectInfo>,
  params: DiscoverQueryValidatorParams,
): DiscoverQueryListItem[] {
  let result = [...queries];

  if (params.query_name_filter != null) {
    const filter = params.query_name_filter.toLowerCase();
    result = result.filter(q => q.name.toLowerCase().includes(filter));
  }

  if (params.project_slugs != null && params.project_slugs.length > 0) {
    const resolvedIds = new Set<number>();
    for (const [id, proj] of projectsMap.entries()) {
      if ((params.project_slugs as string[]).includes(proj.slug)) {
        resolvedIds.add(Number(id));
      }
    }
    result = result.filter(q => q.projects.some(pid => resolvedIds.has(pid)));
  }

  result.sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime());
  return result.slice(0, MAX_QUERIES_TO_VALIDATE);
}

function enrichWithDetails(
  queries: DiscoverQueryListItem[],
  detailMap: Map<string, DiscoverQueryDetail>,
): EnrichedQuery[] {
  return queries.map(q => {
    const detail = detailMap.get(String(q.id));
    const warnings: string[] = [];
    if (!detail) {
      warnings.push("detail_fetch_failed");
      return { ...q, groupby: [], orderby: "", createdBy: null, dateUpdated: null, warnings };
    }
    return {
      ...q,
      groupby: detail.groupby ?? detail.groupBy ?? [],
      orderby: detail.orderby ?? "",
      createdBy: detail.createdBy ?? null,
      dateUpdated: detail.dateUpdated ?? null,
      warnings,
    };
  });
}

function computeValidations(
  enrichedQueries: EnrichedQuery[],
  projectsMap: Map<string, ProjectInfo>,
  fieldsToValidate: string[] | null,
): ValidatedQuery[] {
  return enrichedQueries.map(q => {
    const resolvedProjects = q.projects.map(pid => {
      const proj = projectsMap.get(String(pid));
      if (proj) return { id: String(pid), slug: proj.slug, name: proj.name, stale: false };
      return { id: String(pid), slug: "unknown", name: "unknown", stale: true };
    });

    let fieldCoveragePct = 100;
    let missingFields: string[] = [];
    if (fieldsToValidate && fieldsToValidate.length > 0) {
      const covered = q.fields.filter(f => fieldsToValidate.includes(f)).length;
      fieldCoveragePct = Math.round((covered / fieldsToValidate.length) * 100);
      missingFields = fieldsToValidate.filter(f => !q.fields.includes(f));
    }

    const warnings = [...q.warnings];
    if (q.groupby.length === 0) warnings.push("no_groupby");
    if (!q.query || q.query === "") warnings.push("empty_filter");
    if (resolvedProjects.some(p => p.stale)) warnings.push("stale_project_refs");

    return { ...q, resolvedProjects, field_coverage_pct: fieldCoveragePct, missing_fields: missingFields, warnings };
  });
}

function sortValidated(queries: ValidatedQuery[]): ValidatedQuery[] {
  return [...queries].sort((a, b) => {
    const coverageDiff = a.field_coverage_pct - b.field_coverage_pct;
    if (coverageDiff !== 0) return coverageDiff;
    return b.warnings.length - a.warnings.length;
  });
}

function computeSummary(sortedResults: ValidatedQuery[], totalQueried: number): ValidationSummary {
  const avgFieldCoveragePct =
    sortedResults.length > 0
      ? Math.round(
          sortedResults.reduce((acc, q) => acc + q.field_coverage_pct, 0) / sortedResults.length,
        )
      : 0;
  return {
    totalQueried,
    totalMatched: sortedResults.length,
    avgFieldCoveragePct,
    noGroupbyCount: sortedResults.filter(q => q.warnings.includes("no_groupby")).length,
    emptyFilterCount: sortedResults.filter(q => q.warnings.includes("empty_filter")).length,
    staleProjectCount: sortedResults.filter(q => q.warnings.includes("stale_project_refs")).length,
    globalMissingFields: [...new Set(sortedResults.flatMap(q => q.missing_fields))].sort(),
  };
}

// ─── Output helpers ──────────────────────────────────────────────

function buildOutput(
  shown: ValidatedQuery[],
  totalMatched: number,
  totalQueried: number,
  summary: ValidationSummary,
  params: DiscoverQueryValidatorParams,
): string {
  const headers = ["Name", "Projects", "Field Coverage %", "Missing Fields", "Warnings", "GroupBy", "Filter"];
  const rows: Record<string, string>[] = shown.map(q => ({
    "Name": q.name,
    "Projects": q.resolvedProjects.map(p => p.slug).join(", ") || "none",
    "Field Coverage %": String(q.field_coverage_pct),
    "Missing Fields": q.missing_fields.join(", ") || "none",
    "Warnings": q.warnings.join(", ") || "none",
    "GroupBy": q.groupby.join(", ") || "none",
    "Filter": q.query || "(empty)",
  }));

  const contextLine = `Validated ${totalMatched} of ${totalQueried} saved Discover queries in ${params.organization_slug} | avg field coverage: ${summary.avgFieldCoveragePct}%`;
  const table = formatCSV(headers, rows);

  const kvLines = [
    `Total Queries in Org: ${summary.totalQueried}`,
    `Matched Queries: ${summary.totalMatched}`,
    `Avg Field Coverage %: ${summary.avgFieldCoveragePct}%`,
    `No GroupBy Count: ${summary.noGroupbyCount}`,
    `Empty Filter Count: ${summary.emptyFilterCount}`,
    `Stale Project Refs: ${summary.staleProjectCount}`,
  ].join("\n");

  const globalMissingList =
    summary.globalMissingFields.length > 0
      ? summary.globalMissingFields.map(f => `- ${f}`).join("\n")
      : "- (none)";

  return [
    contextLine,
    "",
    "## Query Validation Results",
    table,
    "",
    "## Validation Summary",
    kvLines,
    "",
    "## Global Missing Fields",
    globalMissingList,
  ].join("\n");
}

function buildHints(summary: ValidationSummary): string[] {
  const hints: string[] = [
    "Discover query fields support aggregation functions: count(), avg(), p50(), p95(), p99(), failure_rate()",
    "GroupBy is required for segmented analysis — queries without groupby return a single aggregate row covering all matching events",
    "The query filter string uses Sentry Search Syntax: field:value pairs with AND/OR/NOT operators (e.g., 'release:1.0.0 level:error')",
    "Project IDs in saved queries are numeric integers; if a project was deleted its ID will appear as 'unknown' in the resolved projects column",
  ];

  if (summary.noGroupbyCount > 0) {
    hints.push(
      `${summary.noGroupbyCount} queries have no groupby fields — they return a single aggregate bucket which limits segmentation analysis`,
    );
  }
  if (summary.emptyFilterCount > 0) {
    hints.push(
      `${summary.emptyFilterCount} queries have an empty filter string — they scan all events and may be slow on high-volume organizations`,
    );
  }
  if (summary.staleProjectCount > 0) {
    hints.push(
      `${summary.staleProjectCount} queries reference project IDs not found in the current project list — those projects may have been deleted or renamed`,
    );
  }
  if (summary.globalMissingFields.length > 0) {
    hints.push(
      `Fields not covered across validated queries: ${summary.globalMissingFields.join(", ")} — add these to query field selections for complete analysis`,
    );
  }
  if (summary.avgFieldCoveragePct < 50) {
    hints.push(
      "Average field coverage is below 50% — most validated queries are missing the required fields specified in fields_to_validate",
    );
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const discoverQueryValidatorHandler = async (
  rawParams: DiscoverQueryValidatorParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as DiscoverQueryValidatorParams;

  // Step 1: Fetch c1 (projects) and c2 (saved queries) in parallel
  const [projectsResult, queriesResult] = await Promise.allSettled([
    fetchProjects(ctx, params.organization_slug),
    fetchSavedQueries(ctx, params.organization_slug),
  ]);

  // c2 is CRITICAL — throw if failed
  if (queriesResult.status === "rejected") {
    throw queriesResult.reason as Error;
  }
  const allQueries = queriesResult.value;

  // c1 is ENRICHMENT — degrade gracefully
  const projects = projectsResult.status === "fulfilled" ? projectsResult.value : [];

  // t1: Build projects map
  const projectsMap = buildProjectsMap(projects);

  // t2: Filter, sort, slice
  const filteredQueries = filterQueries(allQueries, projectsMap, params);
  if (filteredQueries.length === 0) {
    throw noDataError("DiscoverQuery", `saved queries in ${params.organization_slug}`);
  }

  // Fetch c3 for each filtered query in parallel (SKIP on failure)
  const detailSettled = await Promise.allSettled(
    filteredQueries.map(q => fetchQueryDetail(ctx, params.organization_slug, String(q.id))),
  );

  const detailMap = new Map<string, DiscoverQueryDetail>();
  detailSettled.forEach((result, i) => {
    if (result.status === "fulfilled") {
      const qid = String(filteredQueries[i]!.id);
      detailMap.set(qid, result.value);
    }
  });

  // t3: Enrich with detail data
  const enrichedQueries = enrichWithDetails(filteredQueries, detailMap);

  // t4: Compute validations
  const fieldsToValidate = params.fields_to_validate != null
    ? (params.fields_to_validate as string[])
    : null;
  const validatedQueries = computeValidations(enrichedQueries, projectsMap, fieldsToValidate);

  // t5: Sort by coverage ASC, warnings DESC
  const sortedResults = sortValidated(validatedQueries);

  // t6: Aggregate summary
  const summary = computeSummary(sortedResults, allQueries.length);

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedResults.length;
  const shown = sortedResults.slice(0, maxResults);

  const content = buildOutput(shown, total, allQueries.length, summary, params);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  const hints = buildHints(summary);

  return { content: trimmed, hints, pagination };
};

void DiscoverQueryValidatorInput;
