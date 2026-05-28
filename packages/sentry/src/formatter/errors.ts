// Pedagogic error handler for Sentry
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
    // Classify known Sentry error patterns
    if (error.message.includes("429") || error.message.includes("rate limit")) {
      return {
        error: "rate_limited",
        message: "Sentry API rate limit exceeded.",
        hint: "Wait a few minutes and retry. Check your Sentry plan's API rate limits.",
      };
    }

    if (error.message.includes("401") || error.message.includes("Unauthorized")) {
      return {
        error: "auth_failed",
        message: "Sentry API authentication failed. Check your auth token.",
        hint: "Verify SENTRY_AUTH_TOKEN is a valid auth token from your Sentry settings.",
      };
    }

    if (error.message.includes("403") || error.message.includes("Forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by Sentry API.",
        hint: "Your auth token may lack permissions for this endpoint. Check token scopes in Sentry settings.",
      };
    }

    if (error.message.includes("timeout") || error.message.includes("Timeout")) {
      return {
        error: "timeout",
        message: "Request to Sentry API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "network_error",
        message: "Could not reach Sentry API.",
        hint: "Check network connectivity. Sentry API may be experiencing issues — check https://status.sentry.io/",
      };
    }

    if (error.message.includes("Circuit breaker open")) {
      return {
        error: "circuit_open",
        message: "Too many recent failures for this endpoint. Circuit breaker engaged.",
        hint: "Wait 60 seconds for the circuit breaker to reset, then retry.",
      };
    }

    // Sentry API 5xx errors (after retries exhausted)
    if (/\b5\d{2}\b/.test(error.message)) {
      return {
        error: "upstream_error",
        message: "Sentry API returned a server error after retries.",
        hint: "This is a Sentry-side issue. Check https://status.sentry.io/ and retry later.",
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
    "Verify the resource exists and you have the correct organization/project slug.",
  );
}

export function organizationNotFoundError(
  slug: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "organization_not_found",
    `Organization '${sanitizeForOutput(slug)}' not found.`,
    "Check the organization slug. Use sentry_list_organizations to see available organizations.",
  );
}

export function projectNotFoundError(
  slug: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "project_not_found",
    `Project '${sanitizeForOutput(slug)}' not found.`,
    "Check the project slug. Use sentry_list_projects to see available projects.",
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

// ─── Input validation helpers ───────────────────────────────────

/**
 * Validate that a required string parameter is present and is a non-empty string.
 * Throws ToolExecutionError if missing or wrong type.
 */
export function validateRequiredString(
  params: Record<string, unknown> | null | undefined,
  field: string,
  label?: string,
): void {
  const value = params?.[field];
  if (value === undefined || value === null || typeof value !== "string" || value.trim() === "") {
    throw validationError(field, `${label ?? field} is required and must be a non-empty string`);
  }
}

/**
 * Validate that a required string array parameter is present and is a non-empty array of strings.
 * Throws ToolExecutionError if missing or wrong type.
 */
export function validateRequiredStringArray(
  params: Record<string, unknown> | null | undefined,
  field: string,
  label?: string,
): void {
  const value = params?.[field];
  if (!Array.isArray(value) || value.length === 0) {
    throw validationError(field, `${label ?? field} is required and must be a non-empty array of strings`);
  }
  for (const item of value) {
    if (typeof item !== "string") {
      throw validationError(field, `All items in ${label ?? field} must be strings`);
    }
  }
}
