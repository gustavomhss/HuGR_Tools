// Structured logging for MCP tool calls.
// Emits one JSON line per tool call via a configurable sink.
// Zero-cost when no sink is configured (default no-op).

/** A single structured log entry emitted per tool call. */
export interface ToolCallLogEntry {
  /** ISO-8601 timestamp. */
  ts: string;
  /** Severity. */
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
 * Creates a logger function that serialises a `ToolCallLogEntry` and forwards
 * it to the configured sink.
 *
 * @param sink - Where log entries are delivered. Defaults to `nullLogSink`.
 * @returns A `log` function to call at the end of each tool dispatch.
 *
 * @example
 * const log = createLogger(consoleLogSink);
 * log({ toolName: "cf_zones", userId: "u1", plan: "pro",
 *       requestId: 1, durationMs: 42, status: "ok" });
 */
export function createLogger(sink: LogSink = nullLogSink): (
  fields: Omit<ToolCallLogEntry, "ts" | "level" | "kind">,
) => void | Promise<void> {
  return (fields) => {
    const entry: ToolCallLogEntry = {
      ts: new Date().toISOString(),
      level: fields.status === "ok" ? "info" : "warn",
      kind: "tool_call",
      ...fields,
    };
    return sink.write(entry);
  };
}
