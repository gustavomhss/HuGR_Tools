// SS-011: Pedagogic error handler
// INVARIANT: never exposes stack trace, internal paths, or API keys (INV-S005)

import type { ToolError } from "../types/index.js";
// Re-export ToolExecutionError from the kernel so all 5 datadog packages
// share the SAME class identity as the kernel's instanceof check. Prior to
// 2026-05-29 this file declared its own class, causing the kernel dispatch
// loop to fall through to "internal" code mangling for any datadog handler
// error — mirroring the AWS adapter bug that W3-KERNEL fixed for 26 pkgs.
import { ToolExecutionError } from "@hugr/kernel/formatter";
export { ToolExecutionError };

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
    // Classify known error patterns
    if (error.message.includes("429") || error.message.includes("rate limit")) {
      return {
        error: "rate_limited",
        message: "Datadog API rate limit exceeded.",
        hint: "Wait a few minutes and retry, or use a shorter timeframe to reduce API calls.",
      };
    }

    if (error.message.includes("401") || error.message.includes("Unauthorized")) {
      return {
        error: "auth_failed",
        message: "Datadog API authentication failed. Check your API and App keys.",
        hint: "Verify DD-API-KEY (32 hex chars) and DD-APP-KEY (40 hex chars) are correct and active.",
      };
    }

    if (error.message.includes("403") || error.message.includes("Forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by Datadog API.",
        hint: "Your API key may lack permissions for this endpoint. Check Datadog API key scopes.",
      };
    }

    if (error.message.includes("timeout") || error.message.includes("Timeout")) {
      return {
        error: "timeout",
        message: "Request timed out.",
        hint: "Try a shorter timeframe or a more specific query to reduce response size.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "network_error",
        message: "Could not reach Datadog API.",
        hint: "Check network connectivity. Datadog API may be experiencing issues.",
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

// Pre-built error factories for common tool-level errors

export function serviceNotFoundError(
  service: string,
  available?: string[],
): ToolExecutionError {
  const suggestions = available?.slice(0, 5);
  const didYouMean = suggestions?.length
    ? ` Did you mean '${suggestions[0]}'?`
    : "";
  return new ToolExecutionError(
    "service_not_found",
    `No service named '${service}'.${didYouMean}`,
    "Use service_health() with no parameters to list all available services.",
    suggestions,
  );
}

export function tierRestrictedError(
  tool: string,
  userTier: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "tier_restricted",
    `Tool '${tool}' requires PRO tier. Current tier: ${userTier}.`,
    "Upgrade to PRO at https://hugr.dev/pricing to access all tools.",
  );
}

export function noDataError(
  service: string,
  timeframe: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `No data found for '${service}' in the last ${timeframe}.`,
    "Try a longer timeframe or verify the service name and environment.",
  );
}

export function validationError(
  field: string,
  message: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "validation_error",
    `Invalid parameter '${field}': ${message}`,
    "Check the parameter values and try again.",
  );
}
