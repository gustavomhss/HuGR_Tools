// Cloudflare MCP server types

export interface ToolResult {
  content: string;
  hints: string[];
  pagination?: PaginationInfo;
}

export interface PaginationInfo {
  offset: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

export interface ToolError {
  error: string;       // Machine-readable snake_case code
  message: string;     // Human-readable with context
  hint: string;        // Next action or alternative tool
  suggestions?: string[];
}

export type DetailLevel = "concise" | "detailed";
