// Supabase formatter/errors — re-exports kernel ToolExecutionError so instanceof checks
// in tests and handlers resolve to the same class as the adapter's kernel imports.
// INVARIANT: never exposes stack trace, internal paths, or API tokens (INV-S005)

export { ToolExecutionError } from "@hugr/kernel/formatter";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { ToolError } from "../types/index.js";
import { sanitizeForOutput } from "./sanitize.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCode = any;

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
    // Classify known Supabase error patterns
    if (error.message.includes("429") || error.message.includes("rate limit")) {
      return {
        error: "rate_limited",
        message: "Supabase API rate limit exceeded.",
        hint: "Wait a few minutes and retry. Check your Supabase plan's API rate limits.",
      };
    }

    if (error.message.includes("401") || error.message.includes("Unauthorized")) {
      return {
        error: "auth_failed",
        message: "Supabase API authentication failed. Check your access token.",
        hint: "Verify SUPABASE_ACCESS_TOKEN is a valid access token from your Supabase dashboard.",
      };
    }

    if (error.message.includes("403") || error.message.includes("Forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by Supabase API.",
        hint: "Your access token may lack permissions for this endpoint. Check token scopes in Supabase dashboard.",
      };
    }

    if (error.message.includes("timeout") || error.message.includes("Timeout")) {
      return {
        error: "provider_error",
        message: "Request to Supabase API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "provider_error",
        message: "Could not reach Supabase API.",
        hint: "Check network connectivity. Supabase API may be experiencing issues — check https://status.supabase.com/",
      };
    }

    if (error.message.includes("Circuit breaker open")) {
      return {
        error: "provider_error",
        message: "Too many recent failures for this endpoint. Circuit breaker engaged.",
        hint: "Wait 60 seconds for the circuit breaker to reset, then retry.",
      };
    }

    // Supabase API 5xx errors (after retries exhausted)
    if (/\b5\d{2}\b/.test(error.message)) {
      return {
        error: "provider_error",
        message: "Supabase API returned a server error after retries.",
        hint: "This is a Supabase-side issue. Check https://status.supabase.com/ and retry later.",
      };
    }
  }

  // Catch-all: never expose internals
  return {
    error: "internal",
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
    "no_data" as AnyCode,
    `No data found for '${sanitizeForOutput(resource)}' in ${sanitizeForOutput(context)}.`,
    "Verify the resource exists and you have the correct project/organization ID.",
  );
}

export function projectNotFoundError(
  ref: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data" as AnyCode,
    `Project '${sanitizeForOutput(ref)}' not found.`,
    "Check the project ref or ID. Use sb_list_projects to see available projects.",
  );
}

export function organizationNotFoundError(
  id: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data" as AnyCode,
    `Organization '${sanitizeForOutput(id)}' not found.`,
    "Check the organization ID. Use sb_list_organizations to see available organizations.",
  );
}

export function validationError(
  field: string,
  message: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "invalid_params" as AnyCode,
    `Invalid parameter '${sanitizeForOutput(field)}': ${sanitizeForOutput(message)}`,
    "Check the parameter values and try again.",
  );
}
