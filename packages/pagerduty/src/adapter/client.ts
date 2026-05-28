// PagerDutyClient — adapter around @hugr/kernel's BaseHttpClient.
// Auth: Token token=<apiToken> (NOT Bearer — PagerDuty-specific format).
// PagerDuty wraps responses in a top-level key per endpoint (e.g. { incidents: [...] }).
// No universal envelope: handlers receive T directly.

import { BaseHttpClient, type RequestOptions } from "@hugr/kernel/http";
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
