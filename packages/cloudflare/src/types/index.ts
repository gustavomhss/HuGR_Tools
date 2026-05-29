// Cloudflare MCP server types

export interface ToolResult {
  content: string;
  hints: string[];
  pagination?: PaginationInfo;
}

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

export interface ToolError {
  error: string;       // Machine-readable snake_case code
  message: string;     // Human-readable with context
  hint: string;        // Next action or alternative tool
  suggestions?: string[];
}

export type DetailLevel = "concise" | "detailed";
