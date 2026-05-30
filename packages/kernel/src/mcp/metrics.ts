// Metrics hooks for MCP tool calls.
// Provides an abstract MetricsSink interface + a null (no-op) implementation.
// Hosts inject Analytics Engine, Datadog, Prometheus, etc.

/**
 * Named metric counters emitted per tool call.
 * - "tool_calls" — every tool/call dispatch attempt.
 * - "tool_errors" — dispatches that resulted in an error (any error code).
 */
export type CounterMetric = "tool_calls" | "tool_errors";

/**
 * Named metric histograms emitted per tool call.
 * - "tool_duration_ms" — wall-clock duration of the handler execution.
 */
export type HistogramMetric = "tool_duration_ms";

/**
 * Label key-value pairs attached to every metric event.
 * Consumers should treat unknown keys as opaque.
 */
export type MetricLabels = Record<string, string>;

/**
 * Abstract sink for MCP tool-call metrics.
 *
 * Implement this interface and pass it to `ServerConfig.metricsSink`
 * to ship metrics to any backend.
 *
 * @example
 * // Cloudflare Analytics Engine example:
 * const sink: MetricsSink = {
 *   inc: (m, labels) => env.ANALYTICS.writeDataPoint({ indexes: [m], blobs: [labels.tool_name] }),
 *   observe: (m, v, labels) => env.ANALYTICS.writeDataPoint({ doubles: [v], blobs: [labels.tool_name] }),
 * };
 */
export interface MetricsSink {
  /**
   * Increment a counter metric by 1.
   * May return a Promise — async rejections are caught and logged as warnings.
   * @param metric - The counter name.
   * @param labels - Dimensions to associate with this event (e.g. tool_name, plan).
   */
  inc(metric: CounterMetric, labels: MetricLabels): void | Promise<void>;

  /**
   * Record a histogram/gauge value.
   * May return a Promise — async rejections are caught and logged as warnings.
   * @param metric - The histogram name.
   * @param value - The observed value (e.g. duration in ms).
   * @param labels - Dimensions to associate with this observation.
   */
  observe(metric: HistogramMetric, value: number, labels: MetricLabels): void | Promise<void>;
}

/** No-op implementation — zero cost; safe for production when no sink is needed. */
export const nullMetricsSink: MetricsSink = {
  inc: () => undefined,
  observe: () => undefined,
};

/**
 * Standard label set emitted for every tool call.
 * @param toolName - The resolved tool name.
 * @param plan - The user's billing plan.
 * @param status - "ok" or "error".
 * @returns A flat label map suitable for MetricsSink methods.
 */
export function toolCallLabels(
  toolName: string,
  plan: string,
  status: "ok" | "error",
): MetricLabels {
  return { tool_name: toolName, plan, status };
}

/**
 * Records the standard 3-event metric burst for a single tool call:
 * 1. `tool_calls` counter (always).
 * 2. `tool_errors` counter (on error path only).
 * 3. `tool_duration_ms` histogram.
 *
 * @param sink - The MetricsSink to write to.
 * @param toolName - Resolved tool name.
 * @param plan - Authenticated user's plan.
 * @param durationMs - Handler wall-clock duration.
 * @param status - Outcome of the call.
 *
 * @example
 * recordToolMetrics(sink, "cf_zones", "pro", 342, "ok");
 */
export function recordToolMetrics(
  sink: MetricsSink,
  toolName: string,
  plan: string,
  durationMs: number,
  status: "ok" | "error",
): void | Promise<void> {
  const labels = toolCallLabels(toolName, plan, status);
  const results: Array<void | Promise<void>> = [];
  results.push(sink.inc("tool_calls", labels));
  if (status === "error") {
    results.push(sink.inc("tool_errors", labels));
  }
  results.push(sink.observe("tool_duration_ms", durationMs, labels));
  // If any result is a Promise, use allSettled so every rejection is handled
  // independently — Promise.all would leave the second rejection unhandled if
  // two sinks reject concurrently (R6 MEDIUM: W9-PROMISE-ALLSETTLED).
  const promises = results.filter(
    (r): r is Promise<void> => r !== undefined && typeof (r as Promise<void>).catch === "function",
  );
  if (promises.length > 0) {
    return Promise.allSettled(promises).then((settled) => {
      for (const r of settled) {
        if (r.status === "rejected") {
          console.warn("metricsSink record async rejection — dropped:", r.reason);
        }
      }
    });
  }
}
