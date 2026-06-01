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
 * Label set for the error path, adding an `error_code` dimension so alerts and
 * dashboards can break the error rate down by failure class (e.g. distinguish
 * a provider `auth_error` spike from a `rate_limited` spike).
 *
 * Keep `error_code` **low-cardinality** — use the stable `ToolExecutionError`
 * code, never a free-text message — or it will blow up your metrics backend's
 * cardinality budget.
 *
 * @param toolName - The resolved tool name.
 * @param plan - The user's billing plan.
 * @param errorCode - Stable error classification (defaults to "unknown").
 * @returns A flat label map with `status: "error"` and an `error_code`.
 */
export function toolErrorLabels(
  toolName: string,
  plan: string,
  errorCode: string = "unknown",
): MetricLabels {
  return { tool_name: toolName, plan, status: "error", error_code: errorCode };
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
 * @param errorCode - Optional stable error classification. When supplied on the
 *   error path, the `tool_errors` counter is tagged with an `error_code` label
 *   so the error rate can be sliced by failure class. Ignored on success.
 *
 * @example
 * recordToolMetrics(sink, "cf_zones", "pro", 342, "ok");
 * @example
 * recordToolMetrics(sink, "cf_zones", "pro", 980, "error", "provider_auth_error");
 */
export function recordToolMetrics(
  sink: MetricsSink,
  toolName: string,
  plan: string,
  durationMs: number,
  status: "ok" | "error",
  errorCode?: string,
): void | Promise<void> {
  const labels = toolCallLabels(toolName, plan, status);
  const results: Array<void | Promise<void>> = [];
  results.push(sink.inc("tool_calls", labels));
  if (status === "error") {
    // Only attach the `error_code` dimension when a code was supplied — keeps
    // the default emission identical to the historical 3-label shape.
    const errLabels =
      errorCode !== undefined ? toolErrorLabels(toolName, plan, errorCode) : labels;
    results.push(sink.inc("tool_errors", errLabels));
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
