// SentryClient — adapter around @hugr/kernel's BaseHttpClient.
// Sentry returns raw JSON directly — no response envelope.
// Handlers call ctx.provider.get(path, params?) with optional query params.

import { BaseHttpClient, HttpError } from "@hugr/kernel/http";
import { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";

const SENTRY_API_BASE = "https://sentry.io/api/0";

// === Client config ===

export interface SentryClientConfig {
  apiToken: string;
  apiBase?: string;
}

// === Client ===

export class SentryClient extends BaseHttpClient {
  constructor(config: SentryClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid SENTRY_AUTH_TOKEN: expected a valid auth token.",
        "Check that SENTRY_AUTH_TOKEN is set and contains a valid token.",
      );
    }
    super({
      baseUrl: config.apiBase ?? SENTRY_API_BASE,
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/json",
      },
    });
  }

  // Override get() to accept legacy (path, params?) signature used by all handlers.
  // Converts Record<string, string> query params to RequestOptions.query.
  async get<T>(path: string, params?: Record<string, string>): Promise<T> {
    try {
      return await super.get<T>(path, params ? { query: params } : undefined);
    } catch (err) {
      throw this.parseSentryError(err);
    }
  }

  async post<T>(path: string, params?: Record<string, string>): Promise<T> {
    try {
      return await super.post<T>(path, params ? { query: params } : undefined);
    } catch (err) {
      throw this.parseSentryError(err);
    }
  }

  async put<T>(path: string, params?: Record<string, string>): Promise<T> {
    try {
      return await super.put<T>(path, params ? { query: params } : undefined);
    } catch (err) {
      throw this.parseSentryError(err);
    }
  }

  async patch<T>(path: string, params?: Record<string, string>): Promise<T> {
    try {
      return await super.patch<T>(path, params ? { query: params } : undefined);
    } catch (err) {
      throw this.parseSentryError(err);
    }
  }

  async delete<T>(path: string, params?: Record<string, string>): Promise<T> {
    try {
      return await super.delete<T>(path, params ? { query: params } : undefined);
    } catch (err) {
      throw this.parseSentryError(err);
    }
  }

  private parseSentryError(err: unknown): unknown {
    if (err instanceof ToolExecutionError) return err;

    // Extract human-readable { detail } from Sentry error response body (present on 400/404/etc.)
    let sentryDetail: string | undefined;
    if (err instanceof HttpError) {
      try {
        const bodyStr = typeof err.body === "string" ? err.body : JSON.stringify(err.body);
        if (bodyStr) {
          const parsed = JSON.parse(bodyStr) as unknown;
          if (parsed && typeof parsed === "object" && "detail" in parsed && typeof (parsed as Record<string, unknown>)["detail"] === "string") {
            sentryDetail = (parsed as Record<string, unknown>)["detail"] as string;
          }
        }
      } catch {
        // body is not JSON — ignore
      }
    }

    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("429") || msg.includes("rate limit")) {
      return new ToolExecutionError(
        "rate_limited",
        "Sentry API rate limit exceeded.",
        "Wait a few minutes and retry. Check your Sentry plan's API rate limits.",
      );
    }
    if (msg.includes("401") || msg.includes("Unauthorized")) {
      return new ToolExecutionError(
        "auth_failed",
        sentryDetail ? `Sentry: ${sentryDetail}` : "Sentry API authentication failed. Check your auth token.",
        "Verify SENTRY_AUTH_TOKEN is a valid auth token from your Sentry settings.",
      );
    }
    if (msg.includes("403") || msg.includes("Forbidden")) {
      return new ToolExecutionError(
        "forbidden",
        sentryDetail ? `Sentry: ${sentryDetail}` : "Access denied by Sentry API.",
        "Your auth token may lack permissions for this endpoint. Check token scopes in Sentry settings.",
      );
    }
    if (msg.includes("404") || (err instanceof HttpError && err.status === 404)) {
      return new ToolExecutionError(
        "not_found",
        sentryDetail ? `Sentry: ${sentryDetail}` : `Sentry API error: ${sanitizeForError(msg)}`,
        "Verify the resource exists and your token has access.",
      );
    }
    return new ToolExecutionError(
      "provider_error",
      sentryDetail ? `Sentry: ${sentryDetail}` : `Sentry API error: ${sanitizeForError(msg)}`,
      "This may be a temporary issue. Check https://status.sentry.io/",
    );
  }
}
