// Cloudflare API client — custom fetch with retry + circuit breaker
// Auth: Bearer token (CLOUDFLARE_API_TOKEN)
// Base URL: https://api.cloudflare.com/client/v4
// Response envelope: { success, errors, messages, result, result_info }
// Handlers call generic methods directly: ctx.cloudflare.get("/zones", params)
// This avoids maintaining 257+ convenience wrappers for all Cloudflare endpoints.

import { CF_API_BASE, API_CALL_TIMEOUT_MS } from "../constants.js";
import { withRetry } from "./retry.js";
import { CircuitBreaker } from "./circuitBreaker.js";
import { ToolExecutionError, sanitizeForError } from "../formatter/errors.js";

// === Cloudflare response envelope ===

export interface CloudflareResponse<T> {
  success: boolean;
  errors: Array<{ code: number; message: string }>;
  messages: Array<{ code: number; message: string }>;
  result: T;
  result_info?: {
    page?: number;
    per_page?: number;
    total_pages?: number;
    count?: number;
    total_count?: number;
    cursor?: string;
  };
}

// === Client config ===

export interface CloudflareClientConfig {
  apiToken: string;
  apiBase?: string; // Override for testing
}

// === Client ===

export class CloudflareClient {
  private readonly circuitBreaker = new CircuitBreaker();
  private readonly apiBase: string;
  private readonly apiToken: string;

  constructor(config: CloudflareClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid CLOUDFLARE_API_TOKEN: expected a valid API token.",
        "Check that CLOUDFLARE_API_TOKEN is set and contains a valid token.",
      );
    }
    this.apiToken = config.apiToken;
    this.apiBase = config.apiBase ?? CF_API_BASE;
  }

  // === Generic HTTP methods ===

  async get<T>(path: string, params?: Record<string, string>): Promise<CloudflareResponse<T>> {
    return this.request<T>("GET", path, params);
  }

  async post<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<CloudflareResponse<T>> {
    return this.request<T>("POST", path, params, body);
  }

  async put<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<CloudflareResponse<T>> {
    return this.request<T>("PUT", path, params, body);
  }

  async patch<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<CloudflareResponse<T>> {
    return this.request<T>("PATCH", path, params, body);
  }

  async delete<T>(path: string, params?: Record<string, string>): Promise<CloudflareResponse<T>> {
    return this.request<T>("DELETE", path, params);
  }

  // === Internal request method ===

  private async request<T>(
    method: string,
    path: string,
    params?: Record<string, string>,
    body?: Record<string, unknown>,
  ): Promise<CloudflareResponse<T>> {
    const base = this.apiBase.endsWith("/") ? this.apiBase.slice(0, -1) : this.apiBase;
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${base}${normalizedPath}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v);
      }
    }

    const endpoint = path.split("?")[0] ?? path;
    if (this.circuitBreaker.isOpen(endpoint)) {
      // Throw OUTSIDE withRetry — circuit breaker errors are not retryable
      throw new Error(`Circuit breaker open for ${sanitizeForError(endpoint)}. Retry later.`);
    }

    return withRetry(async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), API_CALL_TIMEOUT_MS);

      try {
        const fetchOptions: RequestInit = {
          method,
          headers: {
            Authorization: `Bearer ${this.apiToken}`,
            "Content-Type": "application/json",
          },
          signal: controller.signal,
        };

        if (body && (method === "POST" || method === "PUT" || method === "PATCH")) {
          fetchOptions.body = JSON.stringify(body);
        }

        const res = await fetch(url.toString(), fetchOptions);

        if (!res.ok) {
          this.circuitBreaker.recordFailure(endpoint);
          // Try to extract Cloudflare error details
          let detail = res.statusText;
          try {
            const errorBody = await res.json() as { errors?: Array<{ message: string }> };
            if (errorBody.errors?.[0]?.message) {
              detail = errorBody.errors[0].message;
            }
          } catch {
            // Ignore JSON parse failures on error responses
          }
          throw new Error(`Cloudflare API ${res.status}: ${sanitizeForError(detail)} (${method} ${sanitizeForError(path)})`);
        }

        this.circuitBreaker.recordSuccess(endpoint);
        const cfResponse = (await res.json()) as CloudflareResponse<T>;

        // Cloudflare can return HTTP 200 with success: false.
        // Throw ToolExecutionError (non-retryable by withRetry design).
        if (cfResponse.success === false) {
          const errMsg = cfResponse.errors?.[0]?.message ?? "Unknown Cloudflare error";
          const errCode = cfResponse.errors?.[0]?.code ?? 0;
          throw new ToolExecutionError(
            "cloudflare_error",
            `Cloudflare error ${errCode}: ${sanitizeForError(errMsg)} (${method} ${sanitizeForError(path)})`,
            "Check your API token permissions and the request parameters.",
          );
        }

        return cfResponse;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          this.circuitBreaker.recordFailure(endpoint);
          throw new Error(`Timeout after ${API_CALL_TIMEOUT_MS}ms (${method} ${sanitizeForError(path)})`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    });
  }

}

