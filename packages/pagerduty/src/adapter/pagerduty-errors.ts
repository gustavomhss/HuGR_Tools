// PagerDuty-specific error handling.
// INVARIANT: never exposes stack trace, internal paths, or API tokens (INV-S005)
//
// Generic error primitives (ToolExecutionError, sanitizeForError) are consumed
// from @hugr/kernel/formatter.  This file only keeps PagerDuty-specific logic.

export { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { ToolError } from "../types/index.js";

// ─── Output sanitizer (PagerDuty-specific) ────────────────────────────────────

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
        message: "PagerDuty API rate limit exceeded.",
        hint: "Wait a few minutes and retry. PagerDuty allows ~960 requests/minute for most endpoints.",
      };
    }

    if (error.message.includes("401") || error.message.includes("Unauthorized")) {
      return {
        error: "auth_failed",
        message: "PagerDuty API authentication failed. Check your API token.",
        hint: "Verify PAGERDUTY_API_TOKEN is a valid REST API key from your PagerDuty account.",
      };
    }

    if (error.message.includes("403") || error.message.includes("Forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by PagerDuty API.",
        hint: "Your API token may lack permissions for this endpoint. Check token permissions in PagerDuty settings.",
      };
    }

    if (error.message.includes("timeout") || error.message.includes("Timeout")) {
      return {
        error: "provider_error",
        message: "Request to PagerDuty API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "provider_error",
        message: "Could not reach PagerDuty API.",
        hint: "Check network connectivity. PagerDuty API may be experiencing issues — check https://status.pagerduty.com/",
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
        message: "PagerDuty API returned a server error after retries.",
        hint: "This is a PagerDuty-side issue. Check https://status.pagerduty.com/ and retry later.",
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
    "Verify the resource exists and you have the correct IDs.",
  );
}

export function serviceNotFoundError(
  id: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `Service '${sanitizeForOutput(id)}' not found.`,
    "Check the service ID. Use pagerduty_service_topology_snapshot to see available services.",
  );
}

export function incidentNotFoundError(
  id: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `Incident '${sanitizeForOutput(id)}' not found.`,
    "Check the incident ID. Use pagerduty_incident_health_snapshot to see recent incidents.",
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
