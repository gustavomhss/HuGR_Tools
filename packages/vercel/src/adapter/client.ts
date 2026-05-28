// VercelClient — adapter around @hugr/kernel's BaseHttpClient.
// Vercel returns raw JSON — no response envelope.
// Preserves old calling convention: get(path, params?) and post(path, body?, params?).

import { BaseHttpClient } from "@hugr/kernel/http";
import { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";

const VERCEL_API_BASE = "https://api.vercel.com";

// === Client config ===

export interface VercelClientConfig {
  apiToken: string;
  apiBase?: string;
}

// === Client ===

export class VercelClient extends BaseHttpClient {
  constructor(config: VercelClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid VERCEL_TOKEN: expected a valid API token.",
        "Check that VERCEL_TOKEN is set and contains a valid token.",
      );
    }
    super({
      baseUrl: config.apiBase ?? VERCEL_API_BASE,
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/json",
      },
    });
  }

  // Override to preserve old calling convention: get(path, params?)
  // where params is Record<string, string> (not RequestOptions).
  override get<T>(path: string, params?: Record<string, string>): Promise<T> {
    return this.callWrapped<T>("GET", path, undefined, params);
  }

  override post<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.callWrapped<T>("POST", path, body, params);
  }

  override put<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.callWrapped<T>("PUT", path, body, params);
  }

  override patch<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.callWrapped<T>("PATCH", path, body, params);
  }

  override delete<T>(path: string, params?: Record<string, string>): Promise<T> {
    return this.callWrapped<T>("DELETE", path, undefined, params);
  }

  private async callWrapped<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: Record<string, unknown>,
    params?: Record<string, string>,
  ): Promise<T> {
    try {
      return await super.request<T>(method, path, {
        query: params,
        body,
      });
    } catch (err: unknown) {
      if (err instanceof ToolExecutionError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ToolExecutionError(
        "provider_error",
        `Vercel API error: ${sanitizeForError(msg)} (${method} ${sanitizeForError(path)})`,
        "Check your API token permissions and the request parameters.",
      );
    }
  }
}
