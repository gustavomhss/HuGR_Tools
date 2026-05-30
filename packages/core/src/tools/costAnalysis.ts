// SS-025: Tool 15 — cost_analysis (PRO tier)
// 1 API: Usage Metering (volume data), published list pricing for cost estimates
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { CostAnalysisParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Published list pricing — estimates only, not actual contract rates
const LIST_PRICING = {
  host_per_month: 15,
  custom_metric_per_month: 0.05,
  log_ingestion_per_gb: 0.10,
  apm_span_per_gb: 0.10,
  indexed_log_per_million: 1.70,
} as const;

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
  "30d": 30 * 24 * 60 * 60_000,
};

// Cost categories and their mapping from usage metering product families
type CostCategory = "hosts" | "custom_metrics" | "log_ingestion" | "apm_spans" | "indexed_logs";

const CATEGORY_UNITS: Record<CostCategory, string> = {
  hosts: "hosts",
  custom_metrics: "metrics",
  log_ingestion: "GB",
  apm_spans: "GB",
  indexed_logs: "million events",
};

interface CostRow {
  service: string;
  category: string;
  volume: string;
  unit: string;
  estimated_cost_usd: string;
}

interface ServiceCostAccumulator {
  hosts: number;
  custom_metrics: number;
  log_ingestion: number;
  apm_spans: number;
  indexed_logs: number;
}

const COST_DISCLAIMER =
  "Estimates based on published list pricing, not actual contract rates";

export const costAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as CostAnalysisParams;
  const now = Date.now();
  const timeframe = params.timeframe ?? "30d";
  const timeframeMs = TIMEFRAME_MS[timeframe] ?? 30 * 24 * 60 * 60_000;
  const from = now - timeframeMs;
  const to = now;
  const env = params.environment ?? "production";
  const detail = "concise" as DetailLevel;

  // 1 API: Usage Metering
  const raw = await ctx.provider.getUsageMetering(from, to) as {
    data?: Array<{
      attributes?: {
        product_family?: string;
        measurements?: Array<{
          usage_type?: string;
          value?: number;
        }>;
        tags?: string[];
      };
    }>;
  };

  const usageData = raw.data ?? [];

  // Parse usage data into per-service cost accumulators
  const serviceCosts = new Map<string, ServiceCostAccumulator>();

  for (const entry of usageData) {
    const attrs = entry.attributes ?? {};
    const productFamily = (attrs.product_family ?? "").toLowerCase();
    const measurements = attrs.measurements ?? [];
    const tags = attrs.tags ?? [];

    // Extract service name from tags (e.g., "service:checkout-api")
    const serviceName = extractServiceFromTags(tags);

    // Filter by environment tag
    const entryEnv = extractEnvFromTags(tags);
    if (entryEnv && entryEnv !== env) continue;

    // Filter by specific service if requested
    if (params.service && serviceName !== params.service) continue;

    // Get or create accumulator for this service
    const key = serviceName || "_org_wide_";
    if (!serviceCosts.has(key)) {
      serviceCosts.set(key, newAccumulator());
    }
    const acc = serviceCosts.get(key)!;

    // Map product families to cost categories and accumulate volumes
    for (const measurement of measurements) {
      const usageType = (measurement.usage_type ?? "").toLowerCase();
      const value = measurement.value ?? 0;

      if (productFamily === "infra_hosts" || usageType.includes("host")) {
        acc.hosts += value;
      } else if (productFamily === "custom_metrics" || usageType.includes("custom_metric")) {
        acc.custom_metrics += value;
      } else if (productFamily === "logs" || usageType.includes("logs_ingested")) {
        acc.log_ingestion += value;
      } else if (productFamily === "apm" || usageType.includes("ingested_spans")) {
        acc.apm_spans += value;
      } else if (usageType.includes("indexed_logs") || usageType.includes("logs_indexed")) {
        acc.indexed_logs += value;
      }
    }
  }

  // Build cost rows
  const allRows: CostRow[] = [];

  for (const [serviceName, acc] of serviceCosts) {
    const displayName = serviceName === "_org_wide_" ? "(untagged)" : serviceName;
    const categoryRows = computeCostRows(displayName, acc, timeframe);
    allRows.push(...categoryRows);
  }

  // If no per-service data was found, build org-wide summary from raw totals
  if (allRows.length === 0) {
    const orgAcc = newAccumulator();
    for (const entry of usageData) {
      const attrs = entry.attributes ?? {};
      const productFamily = (attrs.product_family ?? "").toLowerCase();
      const measurements = attrs.measurements ?? [];

      for (const measurement of measurements) {
        const usageType = (measurement.usage_type ?? "").toLowerCase();
        const value = measurement.value ?? 0;

        if (productFamily === "infra_hosts" || usageType.includes("host")) {
          orgAcc.hosts += value;
        } else if (productFamily === "custom_metrics" || usageType.includes("custom_metric")) {
          orgAcc.custom_metrics += value;
        } else if (productFamily === "logs" || usageType.includes("logs_ingested")) {
          orgAcc.log_ingestion += value;
        } else if (productFamily === "apm" || usageType.includes("ingested_spans")) {
          orgAcc.apm_spans += value;
        } else if (usageType.includes("indexed_logs") || usageType.includes("logs_indexed")) {
          orgAcc.indexed_logs += value;
        }
      }
    }

    const orgRows = computeCostRows("(org-wide)", orgAcc, timeframe);
    allRows.push(...orgRows);
  }

  // Sort by estimated_cost descending (most expensive first)
  allRows.sort((a, b) => parseFloat(b.estimated_cost_usd) - parseFloat(a.estimated_cost_usd));

  // If service omitted, show org-wide top 20 services by cost
  const maxResults = params.service ? allRows.length : Math.min(getMaxResults(detail), 20);
  const shownRows = allRows.slice(0, maxResults);

  // Build CSV output
  const headers = ["service", "category", "volume", "unit", "estimated_cost_usd"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  let content = `# cost_analysis response\n\n`;
  content += `## Cost Breakdown`;
  if (params.service) {
    content += ` (${params.service}, ${env}, last ${timeframe})`;
  } else {
    content += ` (org-wide, ${env}, last ${timeframe})`;
  }
  content += `\n\n`;
  content += `> ${COST_DISCLAIMER}\n\n`;
  content += csv;

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  // Total estimated cost
  const totalCost = allRows.reduce((sum, r) => sum + parseFloat(r.estimated_cost_usd), 0);
  hints.push(`Total estimated cost: $${totalCost.toFixed(2)} (last ${timeframe})`);

  // Number of services
  const uniqueServices = new Set(allRows.map((r) => r.service));
  hints.push(`${uniqueServices.size} service(s) with usage data`);

  // Top cost category
  const categoryTotals = new Map<string, number>();
  for (const row of allRows) {
    const prev = categoryTotals.get(row.category) ?? 0;
    categoryTotals.set(row.category, prev + parseFloat(row.estimated_cost_usd));
  }
  let topCategory = "";
  let topCategoryCost = 0;
  for (const [cat, cost] of categoryTotals) {
    if (cost > topCategoryCost) {
      topCategory = cat;
      topCategoryCost = cost;
    }
  }
  if (topCategory) {
    hints.push(`Highest cost category: ${topCategory} ($${topCategoryCost.toFixed(2)})`);
  }

  if (!params.service && allRows.length > maxResults) {
    hints.push(`Showing top ${maxResults} of ${allRows.length} rows. Specify a service for full breakdown.`);
  }

  hints.push(COST_DISCLAIMER);

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content, budget, allRows.length, shownRows.length, 0,
  );

  return { content: finalContent, hints, pagination };
};

// --- Helpers ---

function newAccumulator(): ServiceCostAccumulator {
  return {
    hosts: 0,
    custom_metrics: 0,
    log_ingestion: 0,
    apm_spans: 0,
    indexed_logs: 0,
  };
}

/**
 * Compute cost rows for a given service accumulator.
 * Applies list pricing and normalizes volumes to the correct units.
 * For timeframes shorter than 30d, prorates from the observed period to monthly estimates.
 */
function computeCostRows(
  serviceName: string,
  acc: ServiceCostAccumulator,
  timeframe: string,
): CostRow[] {
  // Proration factor: usage is for the timeframe, pricing is monthly
  // Scale observed usage to a 30-day equivalent for monthly cost estimate
  const timeframeMs = TIMEFRAME_MS[timeframe] ?? 30 * 24 * 60 * 60_000;
  const thirtyDaysMs = 30 * 24 * 60 * 60_000;
  const prorationFactor = thirtyDaysMs / timeframeMs;

  const rows: CostRow[] = [];
  const categories: Array<{
    category: CostCategory;
    volume: number;
    pricePerUnit: number;
  }> = [
    {
      category: "hosts",
      volume: acc.hosts,
      pricePerUnit: LIST_PRICING.host_per_month,
    },
    {
      category: "custom_metrics",
      volume: acc.custom_metrics,
      pricePerUnit: LIST_PRICING.custom_metric_per_month,
    },
    {
      category: "log_ingestion",
      volume: acc.log_ingestion,
      pricePerUnit: LIST_PRICING.log_ingestion_per_gb,
    },
    {
      category: "apm_spans",
      volume: acc.apm_spans,
      pricePerUnit: LIST_PRICING.apm_span_per_gb,
    },
    {
      category: "indexed_logs",
      volume: acc.indexed_logs,
      pricePerUnit: LIST_PRICING.indexed_log_per_million,
    },
  ];

  for (const { category, volume, pricePerUnit } of categories) {
    // Skip categories with zero volume
    if (volume === 0) continue;

    // For hosts and custom_metrics, pricing is per-unit per-month (no volume scaling needed,
    // just prorate if timeframe < 30d to estimate monthly cost)
    // For log_ingestion and apm_spans, volume is in bytes from API — convert to GB
    // For indexed_logs, volume is event count — convert to millions
    let normalizedVolume = volume;
    if (category === "log_ingestion" || category === "apm_spans") {
      // Usage metering returns bytes; convert to GB
      normalizedVolume = volume / (1024 * 1024 * 1024);
    } else if (category === "indexed_logs") {
      // Convert event count to millions
      normalizedVolume = volume / 1_000_000;
    }

    // Estimated monthly cost = observed volume * proration * price per unit
    // For hosts: volume is avg host count, cost = hosts * price/month
    // For metrics: volume is metric count, cost = count * price/month
    // For logs/spans: volume is GB (or millions), cost = volume * price * proration
    let estimatedCost: number;
    if (category === "hosts" || category === "custom_metrics") {
      // These are count-based: the observed count IS the monthly count
      estimatedCost = normalizedVolume * pricePerUnit;
    } else {
      // Volume-based: prorate to monthly estimate
      estimatedCost = normalizedVolume * prorationFactor * pricePerUnit;
    }

    rows.push({
      service: serviceName,
      category,
      volume: formatVolume(normalizedVolume, category),
      unit: CATEGORY_UNITS[category],
      estimated_cost_usd: estimatedCost.toFixed(2),
    });
  }

  return rows;
}

function formatVolume(volume: number, category: CostCategory): string {
  if (category === "hosts") {
    return volume.toFixed(0);
  }
  if (category === "custom_metrics") {
    return volume.toFixed(0);
  }
  if (category === "indexed_logs") {
    return volume.toFixed(3);
  }
  // log_ingestion, apm_spans — GB
  return volume.toFixed(2);
}

function extractServiceFromTags(tags: string[]): string {
  for (const tag of tags) {
    if (tag.startsWith("service:")) {
      return tag.slice("service:".length);
    }
  }
  return "";
}

function extractEnvFromTags(tags: string[]): string | null {
  for (const tag of tags) {
    if (tag.startsWith("env:")) {
      return tag.slice("env:".length);
    }
  }
  return null;
}
