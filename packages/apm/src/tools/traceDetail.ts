// APM Tool 02 — trace_detail (FREE tier)
// Fetches full span tree for a trace_id via searchSpansAdvanced POST API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { TraceDetailParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { escapeQueryValue } from "./queryHelpers.js";

interface SpanNode {
  service: string;
  resource: string;
  duration_ms: number;
  status: string;
  meta: Record<string, unknown>;
}

export const traceDetailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TraceDetailParams;
  const traceId = params.trace_id;

  // XC-004: default 48-hour time window
  const now = Date.now();
  const from = new Date(now - 48 * 60 * 60_000).toISOString();
  const to = new Date(now).toISOString();

  // Fetch all spans for this trace_id
  const raw = (await ctx.provider.searchSpansAdvanced({
    filter: {
      query: `trace_id:${escapeQueryValue(traceId)}`,
      from,
      to,
    },
  })) as {
    data?: Array<{
      attributes?: {
        service?: string;
        resource_name?: string;
        resource?: string;
        duration?: number;
        status?: string;
        start?: string;
        timestamp?: string;
        span_id?: string;
        parent_id?: string;
        meta?: Record<string, unknown>;
        attributes?: Record<string, unknown>;
      };
    }>;
  };

  const spans = raw.data ?? [];

  // EDGE-TD-001: No spans found
  if (spans.length === 0) {
    throw new ToolExecutionError(
      "no_data",
      `No spans found for trace_id '${traceId}'.`,
      "Verify the trace_id is correct. Use trace_search to find valid trace IDs.",
    );
  }

  // Build span tree grouped by service → resource
  const serviceMap = new Map<string, SpanNode[]>();
  let totalDurationMs = 0;

  for (const span of spans) {
    const attrs = span.attributes ?? {};
    const service = attrs.service ?? "unknown";
    const resource = attrs.resource_name ?? attrs.resource ?? "unknown";
    const durationNs = attrs.duration ?? 0;
    const durationMs = durationNs / 1_000_000;
    const status = attrs.status ?? "ok";
    const meta = attrs.meta ?? attrs.attributes ?? {};

    if (durationMs > totalDurationMs) {
      totalDurationMs = durationMs;
    }

    if (!serviceMap.has(service)) {
      serviceMap.set(service, []);
    }

    serviceMap.get(service)!.push({
      service,
      resource,
      duration_ms: durationMs,
      status,
      meta,
    });
  }

  // Build YAML-friendly tree structure
  const tree: Record<string, unknown> = {};

  for (const [service, serviceSpans] of serviceMap.entries()) {
    const resourceEntries: Record<string, unknown>[] = serviceSpans.map((s) => ({
      resource: s.resource,
      duration_ms: parseFloat(s.duration_ms.toFixed(1)),
      status: s.status,
      ...(Object.keys(s.meta).length > 0 ? { meta: s.meta } : {}),
    }));

    tree[service] = resourceEntries;
  }

  const yamlData = {
    trace_id: traceId,
    span_count: spans.length,
    services: tree,
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  const serviceCount = serviceMap.size;
  hints.push(`Trace has ${spans.length} spans across ${serviceCount} service(s)`);
  hints.push(`Total duration: ${totalDurationMs.toFixed(1)}ms`);

  // Count errors
  const errorSpans = spans.filter((s) => s.attributes?.status === "error").length;
  if (errorSpans > 0) {
    hints.push(`${errorSpans} span(s) with error status`);
  }

  // Assemble output
  const header = `# trace_detail response\n\n## Trace: ${traceId}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement (trace_detail has no detail param — use concise)
  const budget = getTokenBudget("concise", ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    spans.length,
    spans.length,
    0,
  );

  return { content, hints, pagination };
};
