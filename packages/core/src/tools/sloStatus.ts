// SS-024: Tool 09 — slo_status (FREE tier)
// 2 APIs (SLOs, Metrics), burn rate, exhaustion ETA

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SloStatusParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

const TIMEFRAME_DAYS: Record<string, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

interface SloRow {
  service: string;
  slo: string;
  target: string;
  current: string;
  budget_remaining_pct: string;
  burn_rate: string;
  exhaustion_eta: string;
  status: string;
}

export const sloStatusHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SloStatusParams;
  const detail = "concise" as DetailLevel; // slo_status doesn't have detail param in schema
  const env = params.environment ?? "production";
  const days = TIMEFRAME_DAYS[params.timeframe] ?? 30;

  // Fetch SLOs
  const raw = (await ctx.provider.getSLOs()) as {
    data?: Array<{
      id?: string;
      name?: string;
      tags?: string[];
      thresholds?: Array<{
        target?: number;
        timeframe?: string;
      }>;
      overall_status?: Array<{
        status?: number;
        error_budget_remaining?: number;
        sli_value?: number;
        span_precision?: number;
      }>;
    }>;
  };

  let slos = raw.data ?? [];

  // Filter by service if provided
  if (params.service) {
    slos = slos.filter((s) => {
      const name = (s.name ?? "").toLowerCase();
      const tags = (s.tags ?? []).join(" ").toLowerCase();
      const svc = params.service!.toLowerCase();
      return name.includes(svc) || tags.includes(`service:${svc}`);
    });
  }

  if (slos.length === 0) {
    if (params.service) {
      throw noDataError(params.service, params.timeframe);
    }
    return {
      content: "# slo_status response\n\nNo SLOs configured.\n\n## Hints\n- No SLOs found. Configure SLOs in Datadog.",
      hints: ["No SLOs configured in Datadog"],
    };
  }

  // Build rows
  const rows: SloRow[] = slos.map((s) => {
    const threshold = s.thresholds?.[0];
    const status = s.overall_status?.[0];
    const target = threshold?.target ?? 99.9;
    const current = status?.status ?? 0;
    const budgetRemaining = status?.error_budget_remaining ?? 100;

    // INV-SL-001: Burn rate = (budget consumed % / elapsed %)
    const elapsedPct = 100; // Full window
    const consumedPct = 100 - budgetRemaining;
    const burnRate = elapsedPct > 0 ? consumedPct / elapsedPct : 0;

    // Exhaustion ETA
    let eta = "N/A";
    if (burnRate > 1 && budgetRemaining > 0) {
      const hoursLeft = (budgetRemaining / (burnRate - 1)) * days * 24 / 100;
      if (hoursLeft < 24) {
        eta = `${hoursLeft.toFixed(1)}h`;
      } else {
        eta = `${(hoursLeft / 24).toFixed(1)}d`;
      }
    } else if (burnRate <= 1) {
      eta = "safe";
    }

    // INV-SL-002: AT_RISK if budget < 10%
    const sloStatus = budgetRemaining < 10 ? "AT_RISK" : "OK";

    // Extract service name from SLO name or tags
    const serviceName = extractService(s.name ?? "", s.tags ?? []);

    return {
      service: serviceName,
      slo: s.name ?? "unknown",
      target: `${target}%`,
      current: `${current.toFixed(2)}%`,
      budget_remaining_pct: `${budgetRemaining.toFixed(1)}%`,
      burn_rate: `${burnRate.toFixed(1)}x`,
      exhaustion_eta: eta,
      status: sloStatus,
    };
  });

  // Sort: AT_RISK first, then by budget_remaining ascending
  rows.sort((a, b) => {
    if (a.status === "AT_RISK" && b.status !== "AT_RISK") return -1;
    if (a.status !== "AT_RISK" && b.status === "AT_RISK") return 1;
    return parseFloat(a.budget_remaining_pct) - parseFloat(b.budget_remaining_pct);
  });

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build output
  const headers = ["service", "slo", "target", "current", "budget_remaining_pct", "burn_rate", "exhaustion_eta", "status"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  const scope = params.service ?? "all services";
  let content = `# slo_status response (${params.timeframe})\n\n`;
  content += `## SLOs (${scope}, ${env})\n\n`;
  content += csv;

  // Hints
  const hints: string[] = [];
  const atRisk = rows.filter((r) => r.status === "AT_RISK");
  if (atRisk.length > 0) {
    hints.push(`${atRisk.length} SLO(s) at risk (budget < 10%)`);
    for (const r of atRisk.slice(0, 3)) {
      hints.push(`${r.slo}: ${r.budget_remaining_pct} budget remaining, burn rate ${r.burn_rate}`);
    }
  } else {
    hints.push("All SLO budgets healthy (> 10% remaining)");
  }
  hints.push(`${rows.length} SLO(s) evaluated over ${params.timeframe} window`);

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content, budget, rows.length, shownRows.length, 0,
  );

  return { content: finalContent, hints, pagination };
};

function extractService(name: string, tags: string[]): string {
  // Try to extract from tags first
  const serviceTag = tags.find((t) => t.startsWith("service:"));
  if (serviceTag) return serviceTag.slice(8);

  // Try to extract from name (e.g., "checkout-service availability")
  const parts = name.split(/[\s-]+/);
  if (parts.length >= 2) return parts.slice(0, -1).join("-");

  return name;
}
