// Vercel-specific error handling.
// INVARIANT: never exposes stack trace, internal paths, or API tokens (INV-S005)
//
// Generic error primitives (ToolExecutionError, sanitizeForError) are consumed
// from @hugr/kernel/formatter.  This file only keeps Vercel-specific logic.

export { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { ToolError } from "../types/index.js";

// ─── Output sanitizer (Vercel-specific) ───────────────────────────────────────

const SQL_KEYWORDS = /\b(DROP|ALTER|DELETE|INSERT|UPDATE|TRUNCATE|EXEC|EXECUTE|UNION|SELECT)\s+(TABLE|DATABASE|INDEX|FROM|INTO|SET)\b/gi;

export function sanitizeForOutput(input: unknown): string {
  if (input === null || input === undefined) return "";
  const str = String(input);
  const firstCrlf = str.search(/[\r\n]/);
  const noCrlf = firstCrlf >= 0 ? str.slice(0, firstCrlf) : str;
  return noCrlf
    .replace(/\x00/g, "")
    .replace(/\.\.\//g, "")
    .replace(SQL_KEYWORDS, "[FILTERED]")
    .replace(/[^a-zA-Z0-9 \-_.:@,=\/#+]/g, "")
    .replace(/  +/g, " ")
    .trim()
    .slice(0, 200);
}

export function sanitizePathSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => {
      if (segment === "") return segment;
      return segment
        .replace(/\x00/g, "")
        .replace(/[\r\n][\s\S]*/g, "")
        .replace(/[<>]/g, "")
        .replace(/\.\./g, "")
        .replace(/[;'"]/g, "")
        .slice(0, 128);
    })
    .join("/");
}

// ─── Provider-specific handleError ────────────────────────────────────────────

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
        error: "provider_error",
        message: "Request to Vercel API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "provider_error",
        message: "Could not reach Vercel API.",
        hint: "Check network connectivity. Vercel API may be experiencing issues — check https://www.vercel-status.com/",
      };
    }

    if (error.message.includes("Circuit breaker open")) {
      return {
        error: "provider_error",
        message: "Too many recent failures for this endpoint. Circuit breaker engaged.",
        hint: "Wait 60 seconds for the circuit breaker to reset, then retry.",
      };
    }

    if (/\b5\d{2}\b/.test(error.message)) {
      return {
        error: "provider_error",
        message: "Vercel API returned a server error after retries.",
        hint: "This is a Vercel-side issue. Check https://www.vercel-status.com/ and retry later.",
      };
    }
  }

  return {
    error: "internal",
    message: "An unexpected error occurred while processing your request.",
    hint: "Please retry. If the issue persists, check your parameters.",
  };
}

// ─── Pre-built error factories ────────────────────────────────────────────────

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
    "no_data",
    `Team '${sanitizeForOutput(slug)}' not found.`,
    "Check the team slug. Use vercel_list_teams to see available teams.",
  );
}

export function projectNotFoundError(
  slug: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `Project '${sanitizeForOutput(slug)}' not found.`,
    "Check the project slug or ID. Use vercel_list_projects to see available projects.",
  );
}

export function validationError(
  field: string,
  message: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "invalid_params",
    `Invalid parameter '${sanitizeForOutput(field)}': ${sanitizeForOutput(message)}`,
    "Check the parameter values and try again.",
  );
}

export function validateRequiredString(value: unknown, name: string): asserts value is string {
  if (!value || typeof value !== "string" || value.trim().length === 0) {
    throw new ToolExecutionError(
      "invalid_params",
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

  if (msg.includes("403") && msg.includes("access group")) {
    return "Access Groups require a Vercel Pro or Enterprise plan. Upgrade at https://vercel.com/pricing";
  }
  if (msg.includes("403") && (msg.includes("Bulk redirects") || msg.includes("bulk-redirects"))) {
    return "Bulk Redirects require a Vercel Pro or Enterprise plan. Upgrade at https://vercel.com/pricing";
  }
  if (msg.includes("403") && msg.includes("log drain")) {
    return "Log Drains require a Vercel Pro or Enterprise plan. Upgrade at https://vercel.com/pricing";
  }
  if (msg.includes("404") && msg.includes("/v1/installations")) {
    return "No marketplace installations found. The Installations API requires active Vercel Marketplace integrations.";
  }
  if (msg.includes("403") && msg.includes("integrations can get account")) {
    return "The Installations account API is restricted to integration tokens. Use a Vercel Marketplace integration configuration ID that belongs to your account.";
  }
  if (msg.includes("404") && msg.includes("/v1/integrations/configuration")) {
    return "Integration configuration not found. Verify the integration_configuration_id exists in your team.";
  }
  if (msg.includes("404") && msg.includes("billing/charges")) {
    return "No billing charges found. This may indicate no billable usage for the specified period, or the billing API is not available for your plan.";
  }
  if (msg.includes("404") && msg.includes("contract-commitments")) {
    return "No contract commitments found for this team.";
  }
  if (msg.includes("404") && msg.includes("connect/networks")) {
    return "Vercel Connect Networks require an Enterprise plan. Contact Vercel sales for access.";
  }
  if (msg.includes("404") && (msg.includes("Log Drain not found") || msg.includes("log-drains"))) {
    return "Log drain not found. Verify the drain_id is correct. Log Drains may require a Pro or Enterprise plan.";
  }
  if (msg.includes("404") && (msg.includes("Sandbox not found") || msg.includes("/v1/sandboxes"))) {
    return "Sandbox not found or sandboxes API not available. Verify the sandbox_id exists and belongs to your team.";
  }
  if (msg.includes("404") && (msg.includes("Artifact not found") || msg.includes("/v8/artifacts"))) {
    return "Artifact not found in the remote cache. Verify the artifact hash is correct and the artifact has not expired.";
  }
  if (msg.includes("404") && msg.includes("API endpoint was not found")) {
    return "This Vercel API endpoint is not available. The feature may require a specific plan or integration configuration.";
  }
  if (msg.includes("403")) {
    return "Access denied. This feature may require a higher Vercel plan or additional permissions. Check your plan at https://vercel.com/pricing";
  }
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
