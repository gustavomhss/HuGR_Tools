// Sentry-specific error handling.
// INVARIANT: never exposes stack trace, internal paths, or API tokens (INV-S005)
//
// Generic error primitives (ToolExecutionError, sanitizeForError) are consumed
// from @hugr/kernel/formatter.  This file only keeps Sentry-specific logic.

export { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { ToolError } from "../types/index.js";

// ─── Output sanitizer (Sentry-specific — broader than sanitizeForError) ───────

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
        .replace(/[#?]/g, "")
        // Strip zero-width, bidi, and invisible control characters
        .replace(/[\u200B-\u200F\u2028-\u202F\u2060-\u206F\uFEFF\u0300-\u036F]/gu, "")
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
        error: "provider_error",
        message: "Request to Sentry API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "provider_error",
        message: "Could not reach Sentry API.",
        hint: "Check network connectivity. Sentry API may be experiencing issues — check https://status.sentry.io/",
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
        message: "Sentry API returned a server error after retries.",
        hint: "This is a Sentry-side issue. Check https://status.sentry.io/ and retry later.",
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
    "Verify the resource exists and you have the correct organization/project slug.",
  );
}

export function organizationNotFoundError(
  slug: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `Organization '${sanitizeForOutput(slug)}' not found.`,
    "Check the organization slug. Use sentry_list_organizations to see available organizations.",
  );
}

export function projectNotFoundError(
  slug: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `Project '${sanitizeForOutput(slug)}' not found.`,
    "Check the project slug. Use sentry_list_projects to see available projects.",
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

/**
 * Validate that a required string parameter is present and is a non-empty string.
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
 * Validate that a required string array parameter is present and non-empty.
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
