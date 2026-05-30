// APM Tool 08 — trace_comparison (PRO tier)
// Compares two traces side-by-side via searchSpansAdvanced
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { TraceComparisonParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import { escapeQueryValue } from "./queryHelpers.js";

interface TraceSummary {
  trace_id: string;
  total_duration_ms: number;
  span_count: number;
  services: string[];
}

export const traceComparisonHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TraceComparisonParams;
  const traceIdA = params.trace_id_a;
  const traceIdB = params.trace_id_b;

  // XC-004: default 48-hour time window
  const now = Date.now();
  const from = new Date(now - 48 * 60 * 60_000).toISOString();
  const to = new Date(now).toISOString();

  // Fetch both traces in parallel via Promise.allSettled
  const [resultA, resultB] = await Promise.allSettled([
    fetchTrace(ctx, traceIdA, from, to),
    fetchTrace(ctx, traceIdB, from, to),
  ]);

  // Validate results — both must succeed
  if (resultA.status === "rejected" && resultB.status === "rejected") {
    throw noDataError(`trace_id:${traceIdA},${traceIdB}`, "all");
  }
  if (resultA.status === "rejected") {
    throw noDataError(`trace_id:${traceIdA}`, "all");
  }
  if (resultB.status === "rejected") {
    throw noDataError(`trace_id:${traceIdB}`, "all");
  }

  const spansA = resultA.value;
  const spansB = resultB.value;

  if (spansA.length === 0 && spansB.length === 0) {
    throw noDataError(`trace_id:${traceIdA},${traceIdB}`, "all");
  }
  if (spansA.length === 0) {
    throw noDataError(`trace_id:${traceIdA}`, "all");
  }
  if (spansB.length === 0) {
    throw noDataError(`trace_id:${traceIdB}`, "all");
  }

  // Summarize each trace
  const summaryA = summarizeTrace(traceIdA, spansA);
  const summaryB = summarizeTrace(traceIdB, spansB);

  // Compute delta
  const durationDiff = summaryB.total_duration_ms - summaryA.total_duration_ms;
  const spanCountDiff = summaryB.span_count - summaryA.span_count;
  const servicesSetA = new Set(summaryA.services);
  const servicesSetB = new Set(summaryB.services);
  const extraInB = summaryB.services.filter((s) => !servicesSetA.has(s));
  const extraInA = summaryA.services.filter((s) => !servicesSetB.has(s));

  // Build YAML structure
  const yamlData = {
    trace_a: {
      trace_id: summaryA.trace_id,
      total_duration_ms: Number(summaryA.total_duration_ms.toFixed(2)),
      span_count: summaryA.span_count,
      services: summaryA.services,
    },
    trace_b: {
      trace_id: summaryB.trace_id,
      total_duration_ms: Number(summaryB.total_duration_ms.toFixed(2)),
      span_count: summaryB.span_count,
      services: summaryB.services,
    },
    delta: {
      duration_diff: Number(durationDiff.toFixed(2)),
      span_count_diff: spanCountDiff,
      extra_services: {
        in_b_not_a: extraInB.length > 0 ? extraInB : [],
        in_a_not_b: extraInA.length > 0 ? extraInA : [],
      },
    },
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  if (durationDiff > 0) {
    hints.push(`Trace B is ${durationDiff.toFixed(1)}ms slower`);
  } else if (durationDiff < 0) {
    hints.push(`Trace B is ${Math.abs(durationDiff).toFixed(1)}ms faster`);
  } else {
    hints.push("Both traces have equal duration");
  }

  if (spanCountDiff > 0) {
    hints.push(`Trace B has ${spanCountDiff} additional span(s)`);
  } else if (spanCountDiff < 0) {
    hints.push(`Trace B has ${Math.abs(spanCountDiff)} fewer span(s)`);
  } else {
    hints.push("Both traces have equal span count");
  }

  if (extraInB.length > 0) {
    hints.push(`Services in B not in A: ${extraInB.join(", ")}`);
  }
  if (extraInA.length > 0) {
    hints.push(`Services in A not in B: ${extraInA.join(", ")}`);
  }

  // Assemble output
  const header = `# trace_comparison response\n\n## Trace A: ${traceIdA} vs Trace B: ${traceIdB}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement (no detail param — use concise)
  const budget = getTokenBudget("concise", ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    2,
    2,
    0,
  );

  return { content, hints, pagination };
};

// --- Data fetchers ---

async function fetchTrace(
  ctx: ToolContext<DatadogClient>,
  traceId: string,
  from: string,
  to: string,
): Promise<SpanRecord[]> {
  const raw = (await ctx.provider.searchSpansAdvanced({
    filter: {
      query: `trace_id:${escapeQueryValue(traceId)}`,
      from,
      to,
    },
  })) as {
    data?: SpanRecord[];
  };

  return raw.data ?? [];
}

// --- Helpers ---

interface SpanRecord {
  attributes?: {
    trace_id?: string;
    service?: string;
    resource_name?: string;
    resource?: string;
    duration?: number;
    timestamp?: string;
    start?: string;
    parent_id?: string;
    type?: string;
  };
}

function summarizeTrace(traceId: string, spans: SpanRecord[]): TraceSummary {
  const servicesSet = new Set<string>();
  let totalDurationMs = 0;

  for (const span of spans) {
    const attrs = span.attributes ?? {};
    const service = attrs.service ?? "unknown";
    servicesSet.add(service);

    // Sum root span durations (spans without parent_id or parent_id = "0")
    const parentId = attrs.parent_id;
    if (!parentId || parentId === "0") {
      const durationNs = attrs.duration ?? 0;
      totalDurationMs += durationNs / 1_000_000;
    }
  }

  // If no root span found, sum all span durations as fallback
  if (totalDurationMs === 0) {
    for (const span of spans) {
      const durationNs = (span.attributes ?? {}).duration ?? 0;
      totalDurationMs += durationNs / 1_000_000;
    }
  }

  return {
    trace_id: traceId,
    total_duration_ms: totalDurationMs,
    span_count: spans.length,
    services: [...servicesSet].sort(),
  };
}
