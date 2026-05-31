// PagerDutyClient — adapter around @hugr/kernel's BaseHttpClient.
// Auth: Token token=<apiToken> (NOT Bearer — PagerDuty-specific format).
// PagerDuty wraps responses in a top-level key per endpoint (e.g. { incidents: [...] }).
// No universal envelope: handlers receive T directly.

import { BaseHttpClient } from "@hugr/kernel/http";
import type { RequestOptions } from "@hugr/kernel/http";
import { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";

const PD_API_BASE = "https://api.pagerduty.com";

// === Client config ===

export interface PagerDutyClientConfig {
  apiToken: string;
  apiBase?: string;
}

// === Client ===

export class PagerDutyClient extends BaseHttpClient {
  constructor(config: PagerDutyClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid PAGERDUTY_API_TOKEN: expected a valid token.",
        "Check that PAGERDUTY_API_TOKEN is set and contains a valid token.",
      );
    }
    super({
      baseUrl: config.apiBase ?? PD_API_BASE,
      headers: {
        Authorization: `Token token=${config.apiToken}`,
        Accept: "application/vnd.pagerduty+json;version=2",
        "Content-Type": "application/json",
      },
    });
  }

  // === Error parsing ===

  private parsePagerDutyError(body: unknown): string | null {
    if (typeof body !== "object" || body === null) return null;
    const b = body as Record<string, unknown>;
    const errObj = b["error"] as Record<string, unknown> | undefined;
    if (errObj?.["message"] && typeof errObj["message"] === "string") {
      return errObj["message"];
    }
    if (typeof b["message"] === "string") return b["message"];
    return null;
  }

  // === Convenience get() that accepts flat query-param records ===
  // Handlers call ctx.provider.get(path, flatQueryRecord) where flatQueryRecord is a
  // plain key→value map of URL query parameters (e.g. { limit: "100", since: "..." }).
  // This overload normalises the flat record into { query: flatQueryRecord } before
  // delegating to the parent implementation.  It also handles the legacy pattern where
  // handlers pass { query: "search-string" } intending the PagerDuty ?query= filter —
  // those are normalised to { query: { query: "search-string" } }.

  override get<T>(path: string, opts?: Record<string, string | undefined>): Promise<T>;
  override get<T>(path: string, opts?: RequestOptions): Promise<T>;
  override get<T>(path: string, opts?: RequestOptions | Record<string, string | undefined>): Promise<T> {
    if (opts === undefined || opts === null) {
      return super.get<T>(path);
    }
    // Check if the value of any field is a non-string object (AbortSignal, body, nested
    // record) which indicates this is already a proper RequestOptions rather than a flat
    // query-param map.
    const hasComplexValue = Object.values(opts).some(
      (v) => v !== null && v !== undefined && typeof v !== "string",
    );
    if (hasComplexValue) {
      // Treat as RequestOptions — pass through directly.
      return super.get<T>(path, opts as RequestOptions);
    }
    // All values are strings (or undefined) — treat the whole object as flat query params.
    return super.get<T>(path, { query: opts as Record<string, string | undefined> });
  }

  // === Convenience post() that accepts a body object directly ===
  // Handlers call ctx.provider.post(path, bodyObject) where bodyObject is the JSON body
  // to send.  This overload wraps it in { body: bodyObject } for the parent.

  override post<T>(path: string, opts?: Record<string, unknown>): Promise<T>;
  override post<T>(path: string, opts?: RequestOptions): Promise<T>;
  override post<T>(path: string, opts?: RequestOptions | Record<string, unknown>): Promise<T> {
    if (opts === undefined || opts === null) {
      return super.post<T>(path);
    }
    // If the only keys present are known RequestOptions keys, pass through unchanged.
    const knownKeys = new Set(["query", "body", "headers", "signal"]);
    const keys = Object.keys(opts);
    const isRequestOptions = keys.length > 0 && keys.every((k) => knownKeys.has(k));
    if (isRequestOptions) {
      return super.post<T>(path, opts as RequestOptions);
    }
    // Treat the entire object as the JSON request body.
    return super.post<T>(path, { body: opts });
  }

  // === Override request to handle PagerDuty HTTP errors ===

  protected override async request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    opts?: RequestOptions,
  ): Promise<T> {
    try {
      return await super.request<T>(method, path, opts);
    } catch (err: unknown) {
      if (err instanceof ToolExecutionError) throw err;
      // Re-throw as provider_error with PagerDuty context
      const msg = err instanceof Error ? err.message : String(err);
      throw new ToolExecutionError(
        "provider_error",
        `PagerDuty error: ${sanitizeForError(msg)} (${method} ${sanitizeForError(path)})`,
        "Check https://status.pagerduty.com/ and verify your API token permissions.",
      );
    }
  }
}
