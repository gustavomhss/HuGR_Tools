import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { ResourceCatalogReviewInput } from "./schema.js";
import type {
  ResourceCatalogReviewParams,
  ApplicationListItem,
  ApplicationDetail,
  ApplicationClassified,
  ApplicationListResponse,
  ApplicationDetailResponse,
  AccountResponse,
  CatalogSummary,
  AccountInfo,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

void ResourceCatalogReviewInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchApplicationList(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ApplicationListItem[]>> {
  return ctx.provider.get<ApplicationListItem[]>(
    `/accounts/${accountId}/resource-library/applications`,
  );
}

async function fetchApplicationDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  appId: string,
): Promise<CloudflareResponse<ApplicationDetailResponse["result"]>> {
  return ctx.provider.get<ApplicationDetailResponse["result"]>(
    `/accounts/${accountId}/resource-library/applications/${appId}`,
  );
}

async function fetchAccount(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccountResponse["result"]>> {
  return ctx.provider.get<AccountResponse["result"]>(
    `/accounts/${accountId}`,
  );
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeFreshness(
  app: ApplicationDetail,
  thresholdDays: number,
): ApplicationClassified {
  const daysSinceModified = Math.floor(
    (Date.now() - new Date(app.modified_on).getTime()) / 86400000,
  );
  let freshnessClassification: "current" | "stale" | "deprecated";
  if (app.status === "deprecated" || daysSinceModified > thresholdDays * 2) {
    freshnessClassification = "deprecated";
  } else if (daysSinceModified > thresholdDays) {
    freshnessClassification = "stale";
  } else {
    freshnessClassification = "current";
  }
  return { ...app, days_since_modified: daysSinceModified, freshness_classification: freshnessClassification };
}

const FRESHNESS_WEIGHT: Record<string, number> = { deprecated: 0, stale: 1, current: 2 };

function compareApplications(a: ApplicationClassified, b: ApplicationClassified): number {
  const weightDiff =
    (FRESHNESS_WEIGHT[a.freshness_classification] ?? 0) - (FRESHNESS_WEIGHT[b.freshness_classification] ?? 0);
  if (weightDiff !== 0) return weightDiff;
  const daysDiff = b.days_since_modified - a.days_since_modified;
  if (daysDiff !== 0) return daysDiff;
  return a.name.localeCompare(b.name);
}

function computeCatalogSummary(apps: ApplicationClassified[]): CatalogSummary {
  return {
    total_count: apps.length,
    current_count: apps.filter(a => a.freshness_classification === "current").length,
    stale_count: apps.filter(a => a.freshness_classification === "stale").length,
    deprecated_count: apps.filter(a => a.freshness_classification === "deprecated").length,
  };
}

function deriveAccountInfo(response: CloudflareResponse<AccountResponse["result"]> | null, accountId: string): AccountInfo {
  if (!response || !response.success) {
    return { id: accountId, name: "Unknown", status: "unverified" };
  }
  return { id: response.result.id, name: response.result.name, status: "active" };
}

// ─── Handler ─────────────────────────────────────────────────────

export const resourceCatalogReviewHandler = async (
  params: ResourceCatalogReviewParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const threshold = params.staleness_threshold_days;

  // Step 1: Fetch c1 (list) and c3 (account) in parallel
  const [r1, r3] = await Promise.allSettled([
    fetchApplicationList(ctx, params.account_id),
    fetchAccount(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  const apps: ApplicationListItem[] = r1.value.result ?? [];
  if (apps.length === 0) throw noDataError("ResourceLibrary", "no applications found in account");

  const accountResponse = r3.status === "fulfilled" ? r3.value : null;

  // Step 2 (c2): Enrich each app with detail in parallel
  const detailResults = await Promise.allSettled(
    apps.map(app => fetchApplicationDetail(ctx, params.account_id, app.id)),
  );

  const enriched: ApplicationDetail[] = apps.map((app, i) => {
    const r = detailResults[i]!;
    const description =
      r.status === "fulfilled" ? (r.value.result?.description ?? null) : null;
    return { ...app, description };
  });

  // Steps t3–t6: Classify, sort, aggregate, extract account info
  const classified = enriched.map(app => computeFreshness(app, threshold));
  const sorted = [...classified].sort(compareApplications);
  const summary = computeCatalogSummary(classified);
  const accountInfo = deriveAccountInfo(accountResponse, params.account_id);

  // Step 3: Format output with token budget
  const maxResults = getMaxResults("concise");
  const total = sorted.length;
  const shown = sorted.slice(0, maxResults);

  const rows: Record<string, string>[] = shown.map(app => ({
    "Name": app.name,
    "Version": app.version,
    "Status": app.status,
    "Freshness": app.freshness_classification,
    "Days Since Modified": String(app.days_since_modified),
    "Description": app.description ?? "",
  }));

  const headers = ["Name", "Version", "Status", "Freshness", "Days Since Modified", "Description"];
  const csv = formatCSV(headers, rows);

  const contextLine =
    `Showing ${total} applications in resource library for account ${params.account_id}` +
    ` (${summary.current_count} current, ${summary.stale_count} stale, ${summary.deprecated_count} deprecated)`;

  const summarySection =
    `## Catalog Summary\n` +
    `Total: ${summary.total_count} | Current: ${summary.current_count} | Stale: ${summary.stale_count} | Deprecated: ${summary.deprecated_count}`;

  const ownershipSection =
    `## Account Ownership\nAccount ID: ${accountInfo.id}\nName: ${accountInfo.name}\nStatus: ${accountInfo.status}`;

  const inventorySection = `## Application Inventory\n${csv}`;

  const rawContent = [contextLine, summarySection, ownershipSection, inventorySection].join("\n\n");
  const budget = getTokenBudget("concise");
  const { content, pagination } = enforceTokenBudget(rawContent, budget, total, shown.length, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Freshness classifications: 'current' = modified within staleness_threshold_days, 'stale' = modified beyond threshold, 'deprecated' = status field is 'deprecated' or modified beyond 2x threshold",
    "Default staleness_threshold_days is 90; override with the optional parameter for stricter or looser quarterly review cycles",
    "Account ownership verification requires read access to /accounts/{account_id} — insufficient permissions degrade gracefully to 'unverified' status without blocking the inventory",
  ];
  if (summary.stale_count > 0) {
    hints.push(
      `${summary.stale_count} application(s) have not been updated in over ${threshold} days and are classified as stale`,
    );
  }
  if (summary.deprecated_count > 0) {
    hints.push(
      `${summary.deprecated_count} application(s) are deprecated and should be reviewed for removal from the catalog`,
    );
  }
  if (accountInfo.status === "unverified") {
    hints.push(
      `Account ownership could not be verified — ensure the API token has accounts:read permission for account ${params.account_id}`,
    );
  }

  return { content, hints, pagination };
};
