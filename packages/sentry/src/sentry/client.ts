// Sentry API client — custom fetch with retry + circuit breaker
// Auth: Bearer token (SENTRY_AUTH_TOKEN)
// Base URL: https://sentry.io/api/0
// No response envelope — Sentry returns raw JSON directly.
// Handlers call generic methods directly: ctx.sentry.get("/projects/", params)

import { SENTRY_API_BASE, API_CALL_TIMEOUT_MS } from "../constants.js";
import { withRetry } from "./retry.js";
import { CircuitBreaker } from "./circuitBreaker.js";
import { ToolExecutionError } from "../formatter/errors.js";
import { sanitizeForOutput, sanitizePathSegments } from "../formatter/sanitize.js";

// === Client config ===

export interface SentryClientConfig {
  apiToken: string;
  apiBase?: string; // Override for testing
}

// === Client ===

export class SentryClient {
  private readonly circuitBreaker = new CircuitBreaker();
  private readonly apiBase: string;
  private readonly apiToken: string;

  constructor(config: SentryClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid SENTRY_AUTH_TOKEN: expected a valid auth token.",
        "Check that SENTRY_AUTH_TOKEN is set and contains a valid token.",
      );
    }
    this.apiToken = config.apiToken;
    this.apiBase = config.apiBase ?? SENTRY_API_BASE;
  }

  // === Generic HTTP methods ===

  async get<T>(path: string, params?: Record<string, string>): Promise<T> {
    return this.request<T>("GET", path, params);
  }

  async post<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.request<T>("POST", path, params, body);
  }

  async put<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.request<T>("PUT", path, params, body);
  }

  async patch<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.request<T>("PATCH", path, params, body);
  }

  async delete<T>(path: string, params?: Record<string, string>): Promise<T> {
    return this.request<T>("DELETE", path, params);
  }

  // === Internal request method ===

  private async request<T>(
    method: string,
    rawPath: string,
    params?: Record<string, string>,
    body?: Record<string, unknown>,
  ): Promise<T> {
    // Sanitize each path segment to prevent CRLF/XSS/SQLi injection into API requests
    // This prevents the API from reflecting unsanitized user input in error responses
    const path = sanitizePathSegments(rawPath);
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
      throw new Error(`Circuit breaker open for ${sanitizeForOutput(endpoint)}. Retry later.`);
    }

    try {
    return await withRetry(async () => {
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
          // Try to extract Sentry error details
          let detail = res.statusText;
          try {
            const errorBody = await res.json() as { detail?: string; message?: string; error?: string };
            if (errorBody.detail) {
              detail = errorBody.detail;
            } else if (errorBody.message) {
              detail = errorBody.message;
            } else if (errorBody.error) {
              detail = errorBody.error;
            }
          } catch {
            // Ignore JSON parse failures on error responses
          }
          // 4xx client errors: throw ToolExecutionError (non-retryable)
          // 5xx server errors: throw plain Error (retryable by withRetry)
          const safePath = sanitizeForOutput(path);
          const safeDetail = sanitizeForOutput(detail);
          if (res.status >= 400 && res.status < 500) {
            throw new ToolExecutionError(
              `api_error_${res.status}`,
              `Sentry API ${res.status}: ${safeDetail} (${method} ${safePath})`,
              `Check the request parameters for ${method} ${safePath}`,
            );
          }
          throw new Error(`Sentry API ${res.status}: ${safeDetail} (${method} ${safePath})`);
        }

        this.circuitBreaker.recordSuccess(endpoint);

        // Sentry returns raw JSON — no response envelope
        const data = (await res.json()) as T;
        return data;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          this.circuitBreaker.recordFailure(endpoint);
          throw new Error(`Timeout after ${API_CALL_TIMEOUT_MS}ms (${method} ${sanitizeForOutput(path)})`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    });
    } catch (error) {
      // Convert plain Error (from exhausted retries) to ToolExecutionError
      if (error instanceof ToolExecutionError) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      throw new ToolExecutionError(
        "api_error",
        sanitizeForOutput(msg),
        "This may be a temporary issue. Check https://status.sentry.io/",
      );
    }
  }

}
