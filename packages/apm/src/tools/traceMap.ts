// APM Tool 14 — trace_map (PRO tier)
// Builds a service graph from a single trace via searchSpansAdvanced
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { TraceMapParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import { escapeQueryValue } from "./queryHelpers.js";

interface SpanAttrs {
  span_id?: string;
  parent_id?: string;
  service?: string;
  resource_name?: string;
  resource?: string;
  duration?: number;
}

interface NodeEntry {
  service: string;
  resource: string;
  duration_ms: number;
}

interface EdgeEntry {
  from: string;
  to: string;
  call_count: number;
}

export const traceMapHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TraceMapParams;
  const traceId = params.trace_id;

  // XC-004: default 48-hour time window
  const now = Date.now();
  const from = new Date(now - 48 * 60 * 60_000).toISOString();
  const to = new Date(now).toISOString();

  // Fetch all spans for this trace
  const raw = (await ctx.provider.searchSpansAdvanced({
    filter: {
      query: `trace_id:${escapeQueryValue(traceId)}`,
      from,
      to,
    },
  })) as {
    data?: Array<{
      attributes?: SpanAttrs;
    }>;
  };

  const spans = raw.data ?? [];

  // EDGE-TM-001: No data
  if (spans.length === 0) {
    throw noDataError(traceId, "trace");
  }

  // Build span lookup for parent-child relationships
  const spanMap = new Map<string, { service: string; resource: string; duration_ms: number; parent_id?: string }>();

  for (const span of spans) {
    const attrs = span.attributes ?? {};
    const spanId = attrs.span_id ?? "";
    const service = attrs.service ?? "unknown";
    const resource = attrs.resource_name ?? attrs.resource ?? "unknown";
    const durationNs = attrs.duration ?? 0;
    const durationMs = durationNs / 1_000_000;

    if (spanId) {
      spanMap.set(spanId, {
        service,
        resource,
        duration_ms: durationMs,
        parent_id: attrs.parent_id,
      });
    }
  }

  // Build unique nodes: (service, resource) pairs
  const nodeKey = (service: string, resource: string) => `${service}::${resource}`;
  const nodesMap = new Map<string, NodeEntry>();

  for (const info of spanMap.values()) {
    const key = nodeKey(info.service, info.resource);
    const existing = nodesMap.get(key);
    if (!existing || info.duration_ms > existing.duration_ms) {
      nodesMap.set(key, {
        service: info.service,
        resource: info.resource,
        duration_ms: info.duration_ms,
      });
    }
  }

  const nodes = [...nodesMap.values()].sort((a, b) => b.duration_ms - a.duration_ms);

  // Build edges: parent -> child relationships
  const edgeCountMap = new Map<string, number>();

  for (const info of spanMap.values()) {
    if (!info.parent_id) continue;
    const parent = spanMap.get(info.parent_id);
    if (!parent) continue;

    const edgeKey = `${parent.service}::${info.service}`;
    edgeCountMap.set(edgeKey, (edgeCountMap.get(edgeKey) ?? 0) + 1);
  }

  const edges: EdgeEntry[] = [...edgeCountMap.entries()].map(([key, count]) => {
    const [fromService, toService] = key.split("::");
    return {
      from: fromService!,
      to: toService!,
      call_count: count,
    };
  });

  // Critical path: longest chain of spans by duration
  // Build adjacency list from parent -> children
  const childrenOf = new Map<string, string[]>();
  const rootSpans: string[] = [];

  for (const [spanId, info] of spanMap.entries()) {
    if (!info.parent_id || !spanMap.has(info.parent_id)) {
      rootSpans.push(spanId);
    } else {
      const siblings = childrenOf.get(info.parent_id) ?? [];
      siblings.push(spanId);
      childrenOf.set(info.parent_id, siblings);
    }
  }

  // DFS to find critical path (longest cumulative duration)
  function findCriticalPath(spanId: string): { path: string[]; duration: number } {
    const info = spanMap.get(spanId)!;
    const children = childrenOf.get(spanId) ?? [];

    if (children.length === 0) {
      return { path: [info.service], duration: info.duration_ms };
    }

    let longest = { path: [] as string[], duration: 0 };
    for (const childId of children) {
      const result = findCriticalPath(childId);
      if (result.duration > longest.duration) {
        longest = result;
      }
    }

    return {
      path: [info.service, ...longest.path],
      duration: info.duration_ms + longest.duration,
    };
  }

  let criticalPath = { path: [] as string[], duration: 0 };
  for (const rootId of rootSpans) {
    const result = findCriticalPath(rootId);
    if (result.duration > criticalPath.duration) {
      criticalPath = result;
    }
  }

  // Deduplicate consecutive identical services in critical path
  const dedupedPath: string[] = [];
  for (const svc of criticalPath.path) {
    if (dedupedPath.length === 0 || dedupedPath[dedupedPath.length - 1] !== svc) {
      dedupedPath.push(svc);
    }
  }

  const criticalPathStr = dedupedPath.length > 0
    ? `${dedupedPath.join(" -> ")} (${criticalPath.duration.toFixed(1)}ms)`
    : "N/A";

  // Build YAML output
  const outputData: Record<string, unknown> = {
    trace_id: traceId,
    nodes: nodes.map((n) => ({
      service: n.service,
      resource: n.resource,
      duration_ms: parseFloat(n.duration_ms.toFixed(1)),
    })),
    edges: edges.map((e) => ({
      from: e.from,
      to: e.to,
      call_count: e.call_count,
    })),
    critical_path: criticalPathStr,
  };

  const yamlContent = formatYAML(outputData);

  // Collect unique services
  const uniqueServices = new Set(nodes.map((n) => n.service));

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Trace spans ${uniqueServices.size} services`);
  if (dedupedPath.length > 0) {
    hints.push(`Critical path: ${criticalPathStr}`);
  }

  // Assemble output
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = `# trace_map response\n\n${yamlContent}${hintsSection}`;

  // Token budget enforcement
  const budget = getTokenBudget("concise", ctx.env);
  const totalItems = nodes.length + edges.length;
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    totalItems,
    totalItems,
    0,
  );

  return { content, hints, pagination };
};
