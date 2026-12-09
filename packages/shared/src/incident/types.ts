// Core types for incident-grade (composite) tools.
import type { MemoryStore } from "./memory.js";

/** Internal analysis result: `content` is markdown, `structured` the machine payload.
 *  `toToolResult()` converts it to the repo's `ToolResult` ({content, hints}). */
export interface IncidentResult<T = unknown> {
  /** Markdown summary: decision sentence first, then evidence, then the SKILL block. */
  content: string;
  /** Machine-parseable payload. Always contains `skill` once wrapped with withSkill. */
  structured: T;
}

/** Per-call context handed to the analysis core. Built by the tool handler from the kernel ToolContext. */
export interface IncidentContext<C> {
  /** Provider clients; optional ones may be undefined (=> degraded mode). */
  clients: C;
  /** Clock in epoch milliseconds (injectable for tests). */
  now: () => number;
  /** Optional fingerprint memory (recurrence detection). */
  memory?: MemoryStore | undefined;
}

/** A time window in epoch seconds, [start, end). */
export interface TimeWindow {
  start: number;
  end: number;
}
