// Pedagogic error handler for PagerDuty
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
    // Classify known PagerDuty error patterns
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
        error: "timeout",
        message: "Request to PagerDuty API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "network_error",
        message: "Could not reach PagerDuty API.",
        hint: "Check network connectivity. PagerDuty API may be experiencing issues — check https://status.pagerduty.com/",
      };
    }

    if (error.message.includes("Circuit breaker open")) {
      return {
        error: "circuit_open",
        message: "Too many recent failures for this endpoint. Circuit breaker engaged.",
        hint: "Wait 60 seconds for the circuit breaker to reset, then retry.",
      };
    }

    // PagerDuty API 5xx errors (after retries exhausted)
    if (/\b5\d{2}\b/.test(error.message)) {
      return {
        error: "upstream_error",
        message: "PagerDuty API returned a server error after retries.",
        hint: "This is a PagerDuty-side issue. Check https://status.pagerduty.com/ and retry later.",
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
    "Verify the resource exists and you have the correct IDs.",
  );
}

export function serviceNotFoundError(
  id: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "service_not_found",
    `Service '${sanitizeForOutput(id)}' not found.`,
    "Check the service ID. Use pagerduty_service_topology_snapshot to see available services.",
  );
}

export function incidentNotFoundError(
  id: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "incident_not_found",
    `Incident '${sanitizeForOutput(id)}' not found.`,
    "Check the incident ID. Use pagerduty_incident_health_snapshot to see recent incidents.",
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
