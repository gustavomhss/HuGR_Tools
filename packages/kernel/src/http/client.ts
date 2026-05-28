// BaseHttpClient — provider-agnostic HTTP client with retry + circuit breaker.
// Providers extend this class; envelope unwrapping lives in the provider adapter.

import type { HttpClientConfig, RequestOptions } from "./types.js";
import { withRetry } from "./retry.js";
import { CircuitBreaker } from "./circuitBreaker.js";
import { HttpError } from "./errors.js";

const DEFAULT_TIMEOUT_MS = 15_000;

export class BaseHttpClient {
  private readonly config: HttpClientConfig;
  private readonly circuitBreaker: CircuitBreaker;

  constructor(config: HttpClientConfig) {
    this.config = config;
    this.circuitBreaker = new CircuitBreaker(config.circuitBreaker);
  }

  protected async request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    opts?: RequestOptions,
  ): Promise<T> {
    const base = this.config.baseUrl.endsWith("/")
      ? this.config.baseUrl.slice(0, -1)
      : this.config.baseUrl;
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${base}${normalizedPath}`);

    if (opts?.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined) url.searchParams.set(k, v);
      }
    }

    const endpoint = path.split("?")[0] ?? path;

    // Circuit breaker check — outside withRetry; not retryable.
    if (this.circuitBreaker.isOpen(endpoint)) {
      throw new Error(`Circuit breaker open for ${endpoint}. Retry later.`);
    }

    const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return withRetry(async () => {
      const controller = new AbortController();
      // If caller passes a signal, also honour it.
      const callerSignal = opts?.signal;
      if (callerSignal?.aborted) controller.abort();
      callerSignal?.addEventListener("abort", () => controller.abort());

      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const mergedHeaders: Record<string, string> = {
          "Content-Type": "application/json",
          ...this.config.headers,
          ...opts?.headers,
        };

        const fetchOptions: RequestInit = {
          method,
          headers: mergedHeaders,
          signal: controller.signal,
        };

        if (
          opts?.body !== undefined &&
          (method === "POST" || method === "PUT" || method === "PATCH")
        ) {
          fetchOptions.body = JSON.stringify(opts.body);
        }

        const res = await fetch(url.toString(), fetchOptions);

        if (!res.ok) {
          this.circuitBreaker.recordFailure(endpoint);
          let body: unknown;
          try {
            body = await res.json();
          } catch {
            body = await res.text().catch(() => res.statusText);
          }
          throw new HttpError(res.status, body, method, path);
        }

        this.circuitBreaker.recordSuccess(endpoint);
        return (await res.json()) as T;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          this.circuitBreaker.recordFailure(endpoint);
          throw new Error(`Request timed out after ${timeoutMs}ms (${method} ${path})`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }, this.config.retry);
  }

  get<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>("GET", path, opts);
  }

  post<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>("POST", path, opts);
  }

  put<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>("PUT", path, opts);
  }

  patch<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>("PATCH", path, opts);
  }

  delete<T>(path: string, opts?: RequestOptions): Promise<T> {
    return this.request<T>("DELETE", path, opts);
  }
}
