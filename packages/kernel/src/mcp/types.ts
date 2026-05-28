// MCP server types — JSON-RPC envelopes and server configuration.

import type { IdentityProvider, User } from "../ports/identity.js";
import type { ToolModule } from "../tool/types.js";

export interface RateLimitPolicy {
  windowMs: number;
  maxRequests: number;
}

export interface ServerConfig<TProvider> {
  name: string;
  version: string;
  identity: IdentityProvider;
  tools: ToolModule<any, TProvider>[];
  buildProvider: (user: User, env: Record<string, unknown>) => TProvider;
  rateLimit?: RateLimitPolicy;
  corsHeaders?: string[];
}

export interface ServerInstance {
  handleRequest(request: Request, env: Record<string, unknown>): Promise<Response>;
  listTools(): Array<{ name: string; description: string; inputSchema: unknown }>;
}

// JSON-RPC 2.0 envelopes

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
  id?: string | number | null;
}

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: "2.0";
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;
