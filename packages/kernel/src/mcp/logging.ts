// Structured logging for MCP tool calls.
// Emits one JSON line per tool call via a configurable sink.
// Zero-cost when no sink is configured (default no-op).

/** A single structured log entry emitted per tool call. */
export interface ToolCallLogEntry {
  /** ISO-8601 timestamp. */
  ts: string;
  /**
   * Severity. `"error"` is reserved for entries promoted by an explicit
   * level mapping (see `createLogger` `level` option); the default mapping
   * uses `"warn"` for the error path so a single failed tool call does not
   * page on its own — alerting is driven by the aggregate error-rate metric.
   */
  level: "info" | "warn" | "error";
  /** Discriminator — always "tool_call". */
  kind: "tool_call";
  /** Correlation ID from the JSON-RPC request. */
  requestId: string | number | null;
  /** Resolved tool name. */
  toolName: string;
  /** Authenticated user ID. */
  userId: string;
  /** User's plan (free / pro / enterprise). */
  plan: string;
  /** Handler wall-clock duration in milliseconds. */
  durationMs: number;
  /** "ok" on success, "error" on any failure path. */
  status: "ok" | "error";
  /** Present only on error path. */
  errorCode?: string;
  /**
   * Bundle/service name (e.g. "hugr-cloudflare"). Optional — set it when a
   * single log stream aggregates multiple Workers so queries can group by
   * service. Stamped automatically when `createLogger` is given a `service`.
   */
  service?: string;
}

/**
 * A sink that receives structured log entries.
 * Implement this interface and pass it to `createLogger` to ship logs to any
 * backend (stdout JSON, Cloudflare Logpush, Datadog, etc.).
 *
 * @example
 * const sink: LogSink = { write: (e) => console.log(JSON.stringify(e)) };
 */
export interface LogSink {
  /**
   * Called once per tool call with the completed log entry.
   * May return a Promise — async rejections are caught and logged as warnings.
   * @param entry - The structured log entry.
   */
  write(entry: ToolCallLogEntry): void | Promise<void>;
}

/** No-op sink — discards all entries. Zero runtime cost. */
export const nullLogSink: LogSink = {
  write: () => undefined,
};

/** stdout JSON sink — suitable for local dev and CF Workers with logpush. */
export const consoleLogSink: LogSink = {
  write: (entry) => {
    // Internal cast: console.log accepts any; no public `any` escapes.
    (console.log as (s: string) => void)(JSON.stringify(entry));
  },
};

/**
 * Maps a `ToolCallLogEntry` to the `level` field. The default mapping keeps
 * the error path at `"warn"` (see `ToolCallLogEntry.level`).
 */
export type LevelMapper = (
  fields: Omit<ToolCallLogEntry, "ts" | "level" | "kind">,
) => ToolCallLogEntry["level"];

/** Default level mapping: ok → info, error → warn. */
export const defaultLevelMapper: LevelMapper = (fields) =>
  fields.status === "ok" ? "info" : "warn";

/**
 * Strict level mapping: ok → info, error → error. Use this when you want every
 * failed tool call to surface at `error` level (e.g. a Datadog log-status
 * facet that drives an error-log-count monitor). Be aware this raises log
 * noise — prefer the metric-driven error-rate alert for paging.
 */
export const errorLevelMapper: LevelMapper = (fields) =>
  fields.status === "ok" ? "info" : "error";

/** Options for {@link createLogger}. */
export interface LoggerOptions {
  /**
   * How the `level` field is derived. Defaults to {@link defaultLevelMapper}
   * (error path → `"warn"`).
   */
  levelMapper?: LevelMapper;
  /**
   * Service/bundle name stamped onto every entry's `service` field. Omit it
   * when logs are already per-service (e.g. one CF Worker = one log stream).
   */
  service?: string;
}

/**
 * Creates a logger function that serialises a `ToolCallLogEntry` and forwards
 * it to the configured sink.
 *
 * @param sink - Where log entries are delivered. Defaults to `nullLogSink`.
 * @param options - Optional level mapping + service stamping.
 * @returns A `log` function to call at the end of each tool dispatch.
 *
 * @example
 * const log = createLogger(consoleLogSink);
 * log({ toolName: "cf_zones", userId: "u1", plan: "pro",
 *       requestId: 1, durationMs: 42, status: "ok" });
 *
 * @example
 * // Promote error-path calls to error level + stamp the bundle name:
 * const log = createLogger(consoleLogSink, {
 *   levelMapper: errorLevelMapper,
 *   service: "hugr-cloudflare",
 * });
 */
export function createLogger(
  sink: LogSink = nullLogSink,
  options: LoggerOptions = {},
): (
  fields: Omit<ToolCallLogEntry, "ts" | "level" | "kind">,
) => void | Promise<void> {
  const levelMapper = options.levelMapper ?? defaultLevelMapper;
  const service = options.service;
  return (fields) => {
    const entry: ToolCallLogEntry = {
      ts: new Date().toISOString(),
      level: levelMapper(fields),
      kind: "tool_call",
      ...fields,
      // Only stamp `service` when the logger was configured with one, and let
      // an explicit per-call `service` (in `fields`) win over the default.
      ...(service !== undefined && fields.service === undefined ? { service } : {}),
    };
    return sink.write(entry);
  };
}
