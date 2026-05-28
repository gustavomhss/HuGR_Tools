// PagerDuty API client — custom fetch with retry + circuit breaker
// Auth: Token token={apiToken} (NOT Bearer!)
// Base URL: https://api.pagerduty.com
// PagerDuty wraps responses in a top-level key (e.g., { incidents: [...] })
// Handlers call generic methods directly: ctx.pagerduty.get("/incidents", params)

import { PAGERDUTY_API_BASE, API_CALL_TIMEOUT_MS } from "../constants.js";
import { withRetry } from "./retry.js";
import { CircuitBreaker } from "./circuitBreaker.js";
import { ToolExecutionError } from "../formatter/errors.js";
import { sanitizeForOutput, sanitizePathSegments } from "../formatter/sanitize.js";

// === Client config ===

export interface PagerDutyClientConfig {
  apiToken: string;
  apiBase?: string; // Override for testing
}

// === Client ===

export class PagerDutyClient {
  private readonly circuitBreaker = new CircuitBreaker();
  private readonly apiBase: string;
  private readonly apiToken: string;

  constructor(config: PagerDutyClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid PAGERDUTY_API_TOKEN: expected a valid API token.",
        "Check that PAGERDUTY_API_TOKEN is set and contains a valid token.",
      );
    }
    this.apiToken = config.apiToken;
    this.apiBase = config.apiBase ?? PAGERDUTY_API_BASE;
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
            Authorization: `Token token=${this.apiToken}`,
            "Content-Type": "application/json",
            Accept: "application/vnd.pagerduty+json;version=2",
          },
          signal: controller.signal,
        };

        if (body && (method === "POST" || method === "PUT" || method === "PATCH")) {
          fetchOptions.body = JSON.stringify(body);
        }

        const res = await fetch(url.toString(), fetchOptions);

        if (!res.ok) {
          this.circuitBreaker.recordFailure(endpoint);
          // Try to extract PagerDuty error details
          let detail = res.statusText;
          try {
            const errorBody = await res.json() as { error?: { message?: string; errors?: string[] }; message?: string };
            if (errorBody.error?.message) {
              detail = errorBody.error.message;
            } else if (errorBody.message) {
              detail = errorBody.message;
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
              `PagerDuty API ${res.status}: ${safeDetail} (${method} ${safePath})`,
              `Check the request parameters for ${method} ${safePath}`,
            );
          }
          throw new Error(`PagerDuty API ${res.status}: ${safeDetail} (${method} ${safePath})`);
        }

        this.circuitBreaker.recordSuccess(endpoint);

        // PagerDuty returns JSON wrapped in top-level keys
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
        "This may be a temporary issue. Check https://status.pagerduty.com/",
      );
    }
  }

}
