// Pedagogic error handler for Vercel
// INVARIANT: never exposes stack trace, internal paths, or API tokens (INV-S005)

import type { ToolError } from "../types/index.js";
import { sanitizeForOutput } from "./sanitize.js";

export class ToolExecutionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly hint: string,
    public readonly suggestions?: string[],
  ) {
    super(message);
    this.name = "ToolExecutionError";
  }
}

export function handleError(error: unknown): ToolError {
  if (error instanceof ToolExecutionError) {
    return {
      error: error.code,
      message: error.message,
      hint: error.hint,
      suggestions: error.suggestions,
    };
  }

  if (error instanceof Error) {
    // Classify known Vercel error patterns
    if (error.message.includes("429") || error.message.includes("rate limit")) {
      return {
        error: "rate_limited",
        message: "Vercel API rate limit exceeded.",
        hint: "Wait a few minutes and retry. Check your Vercel plan's API rate limits.",
      };
    }

    if (error.message.includes("401") || error.message.includes("Unauthorized")) {
      return {
        error: "auth_failed",
        message: "Vercel API authentication failed. Check your auth token.",
        hint: "Verify VERCEL_TOKEN is a valid auth token from your Vercel account settings.",
      };
    }

    if (error.message.includes("403") || error.message.includes("Forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by Vercel API.",
        hint: "Your auth token may lack permissions for this endpoint. Check token scopes in Vercel settings.",
      };
    }

    if (error.message.includes("timeout") || error.message.includes("Timeout")) {
      return {
        error: "timeout",
        message: "Request to Vercel API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "network_error",
        message: "Could not reach Vercel API.",
        hint: "Check network connectivity. Vercel API may be experiencing issues — check https://www.vercel-status.com/",
      };
    }

    if (error.message.includes("Circuit breaker open")) {
      return {
        error: "circuit_open",
        message: "Too many recent failures for this endpoint. Circuit breaker engaged.",
        hint: "Wait 60 seconds for the circuit breaker to reset, then retry.",
      };
    }

    // Vercel API 5xx errors (after retries exhausted)
    if (/\b5\d{2}\b/.test(error.message)) {
      return {
        error: "upstream_error",
        message: "Vercel API returned a server error after retries.",
        hint: "This is a Vercel-side issue. Check https://www.vercel-status.com/ and retry later.",
      };
    }
  }

  // Catch-all: never expose internals
  return {
    error: "internal_error",
    message: "An unexpected error occurred while processing your request.",
    hint: "Please retry. If the issue persists, check your parameters.",
  };
}

// Pre-built error factories

export function noDataError(
  resource: string,
  context: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `No data found for '${sanitizeForOutput(resource)}' in ${sanitizeForOutput(context)}.`,
    "Verify the resource exists and you have the correct team/project slug.",
  );
}

export function teamNotFoundError(
  slug: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "team_not_found",
    `Team '${sanitizeForOutput(slug)}' not found.`,
    "Check the team slug. Use vercel_list_teams to see available teams.",
  );
}

export function projectNotFoundError(
  slug: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "project_not_found",
    `Project '${sanitizeForOutput(slug)}' not found.`,
    "Check the project slug or ID. Use vercel_list_projects to see available projects.",
  );
}

export function validationError(
  field: string,
  message: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "validation_error",
    `Invalid parameter '${sanitizeForOutput(field)}': ${sanitizeForOutput(message)}`,
    "Check the parameter values and try again.",
  );
}

export function validateRequiredString(value: unknown, name: string): asserts value is string {
  if (!value || typeof value !== "string" || value.trim().length === 0) {
    throw new ToolExecutionError(
      "validation_error",
      `${name} is required and must be a non-empty string`,
      `Provide a valid ${name}`,
    );
  }
}

/**
 * Check if a caught error is a Vercel plan/feature limitation or missing resource.
 * Returns a user-friendly message if so, null otherwise.
 */
export function isVercelFeatureError(error: unknown): string | null {
  const msg = error instanceof Error ? error.message : String(error);

  // 403 Access Groups — Pro/Enterprise only
  if (msg.includes("403") && msg.includes("access group")) {
    return "Access Groups require a Vercel Pro or Enterprise plan. Upgrade at https://vercel.com/pricing";
  }
  // 403 Bulk Redirects — Pro/Enterprise only
  if (msg.includes("403") && (msg.includes("Bulk redirects") || msg.includes("bulk-redirects"))) {
    return "Bulk Redirects require a Vercel Pro or Enterprise plan. Upgrade at https://vercel.com/pricing";
  }
  // 403 Log Drains — Pro/Enterprise only
  if (msg.includes("403") && msg.includes("log drain")) {
    return "Log Drains require a Vercel Pro or Enterprise plan. Upgrade at https://vercel.com/pricing";
  }
  // 404 on /v1/installations — marketplace integrations API
  if (msg.includes("404") && msg.includes("/v1/installations")) {
    return "No marketplace installations found. The Installations API requires active Vercel Marketplace integrations.";
  }
  // 403 on /v1/installations — integrations-only endpoint
  if (msg.includes("403") && msg.includes("integrations can get account")) {
    return "The Installations account API is restricted to integration tokens. Use a Vercel Marketplace integration configuration ID that belongs to your account.";
  }
  // 404 on integrations/configuration
  if (msg.includes("404") && msg.includes("/v1/integrations/configuration")) {
    return "Integration configuration not found. Verify the integration_configuration_id exists in your team.";
  }
  // 404 on billing/charges
  if (msg.includes("404") && msg.includes("billing/charges")) {
    return "No billing charges found. This may indicate no billable usage for the specified period, or the billing API is not available for your plan.";
  }
  // 404 on billing/contract-commitments
  if (msg.includes("404") && msg.includes("contract-commitments")) {
    return "No contract commitments found for this team.";
  }
  // 404 Connect Networks
  if (msg.includes("404") && msg.includes("connect/networks")) {
    return "Vercel Connect Networks require an Enterprise plan. Contact Vercel sales for access.";
  }
  // 404 Log Drain not found
  if (msg.includes("404") && (msg.includes("Log Drain not found") || msg.includes("log-drains"))) {
    return "Log drain not found. Verify the drain_id is correct. Log Drains may require a Pro or Enterprise plan.";
  }
  // 404 Sandbox not found or sandboxes endpoint
  if (msg.includes("404") && (msg.includes("Sandbox not found") || msg.includes("/v1/sandboxes"))) {
    return "Sandbox not found or sandboxes API not available. Verify the sandbox_id exists and belongs to your team.";
  }
  // 404 Artifact not found
  if (msg.includes("404") && (msg.includes("Artifact not found") || msg.includes("/v8/artifacts"))) {
    return "Artifact not found in the remote cache. Verify the artifact hash is correct and the artifact has not expired.";
  }
  // Generic 404 on API endpoint not found
  if (msg.includes("404") && msg.includes("API endpoint was not found")) {
    return "This Vercel API endpoint is not available. The feature may require a specific plan or integration configuration.";
  }
  // Generic 403 — permission denied for any feature
  if (msg.includes("403")) {
    return "Access denied. This feature may require a higher Vercel plan or additional permissions. Check your plan at https://vercel.com/pricing";
  }
  // Generic 404 — resource not found (catch-all for any 404 not already handled)
  if (msg.includes("404")) {
    return "The requested resource was not found. Verify the identifiers are correct and the resource exists in your team.";
  }
  return null;
}

/**
 * Build a clean "feature not available" ToolResult instead of throwing.
 */
export function featureNotAvailableResult(
  toolName: string,
  reason: string,
): { content: string; hints: string[] } {
  return {
    content: [
      `${toolName} — unable to complete check`,
      "",
      `## Status`,
      reason,
      "",
      `## What This Means`,
      `The data required for this check is not currently available.`,
      `This is typically because the feature requires a specific Vercel plan,`,
      `no resources of this type have been configured, or the provided identifiers do not match existing resources.`,
      "",
      `## Next Steps`,
      `1. Verify you have the correct plan and permissions`,
      `2. Check that the resource identifiers are correct`,
      `3. Re-run this tool after resolving the above`,
    ].join("\n"),
    hints: [
      reason,
      "Some Vercel features require Pro or Enterprise plan. Check your plan at https://vercel.com/dashboard/settings",
    ],
  };
}
