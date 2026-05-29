// Tool contract types — the interface every tool module must satisfy.

import type { ZodType } from "zod";
import type { User } from "../ports/identity.js";
import type { Clock } from "../ports/clock.js";

/**
 * Optional pagination envelope. Tools that paginate their output (CSV with
 * cursor, page tokens, etc.) attach this to the ToolResult so the host can
 * surface "next page" hints uniformly.
 */
export interface PaginationInfo {
  /** Total items available across all pages (if known). */
  totalItems?: number;
  /** Items included in this response. */
  shownItems?: number;
  /** Current offset/cursor. */
  offset?: number | string;
  /** Cursor / token to request the next page. */
  nextCursor?: string;
  /** Whether more items exist after this page. */
  hasMore?: boolean;
}

export interface ToolResult {
  content: string;
  hints?: string[];
  /** Optional pagination metadata for tools that page their output. */
  pagination?: PaginationInfo;
}

export interface ToolContext<TProvider = unknown> {
  user: User;
  provider: TProvider;
  clock: Clock;
  /**
   * Optional host environment (CF Workers env, Node process.env analog, etc.).
   * Handlers may read deployment-time configuration (e.g. HUGR_TOKEN_BUDGET)
   * to thread into adapter formatters. May be undefined for tests / stdio dev.
   */
  env?: Record<string, unknown>;
  extras?: Record<string, unknown>;
}

export interface ToolModule<TInput = Record<string, unknown>, TProvider = unknown> {
  name: string;
  description: string;
  schema: ZodType<TInput>;
  tags?: string[];
  premium?: boolean;
  /**
   * Scopes required for Maestro to expose this tool to a caller.
   * Populated at manifest-build time by the deterministic mapping rule;
   * source tool files (index.ts) do NOT set this field.
   * Shape: ["hugr:toolkits:read", "hugr:toolkits:provider:<name>", ...]
   */
  required_scope?: string[];
  handler: (input: TInput, ctx: ToolContext<TProvider>) => Promise<ToolResult>;
}
