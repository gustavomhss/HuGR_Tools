// Stripe-specific error handling.
// INVARIANT: never exposes stack trace, internal paths, or API tokens (INV-S005)
//
// Generic error primitives (ToolExecutionError, sanitizeForError) are consumed
// from @hugr/kernel/formatter.  This file only keeps Stripe-specific logic:
// provider-level handleError, sanitizeForOutput/sanitizePathSegments, and
// pre-built error factories specific to Stripe.

export { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { ToolError } from "../types/index.js";

// ─── Output sanitizer (Stripe-specific — broader than sanitizeForError) ───────

// SQL keywords that should never appear verbatim from user input
const SQL_KEYWORDS = /\b(DROP|ALTER|DELETE|INSERT|UPDATE|TRUNCATE|EXEC|EXECUTE|UNION|SELECT)\s+(TABLE|DATABASE|INDEX|FROM|INTO|SET)\b/gi;

export function sanitizeForOutput(input: unknown): string {
  if (input === null || input === undefined) return "";
  const str = String(input);
  const firstCrlf = str.search(/[\r\n]/);
  const noCrlf = firstCrlf >= 0 ? str.slice(0, firstCrlf) : str;
  return noCrlf
    .replace(/\\r\\n[\s\S]*/g, "")
    .replace(/\\r[\s\S]*/g, "")
    .replace(/\\n[\s\S]*/g, "")
    .replace(/\x00/g, "")
    .replace(/\.\.\//g, "")
    .replace(SQL_KEYWORDS, "[FILTERED]")
    .replace(/\\u[0-9a-fA-F]{4}/g, "")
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
        message: "Stripe API rate limit exceeded.",
        hint: "Wait a few minutes and retry. Stripe rate limits vary by endpoint — see https://stripe.com/docs/rate-limits",
      };
    }

    if (error.message.includes("401") || error.message.includes("Unauthorized")) {
      return {
        error: "auth_failed",
        message: "Stripe API authentication failed. Check your API key.",
        hint: "Verify STRIPE_API_KEY is a valid secret key (sk_test_... or sk_live_...) from your Stripe dashboard.",
      };
    }

    if (error.message.includes("403") || error.message.includes("Forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by Stripe API.",
        hint: "Your API key may lack permissions for this endpoint. Check restricted key permissions in Stripe dashboard.",
      };
    }

    if (error.message.includes("timeout") || error.message.includes("Timeout")) {
      return {
        error: "provider_error",
        message: "Request to Stripe API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "provider_error",
        message: "Could not reach Stripe API.",
        hint: "Check network connectivity. Stripe API may be experiencing issues — check https://status.stripe.com/",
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
        message: "Stripe API returned a server error after retries.",
        hint: "This is a Stripe-side issue. Check https://status.stripe.com/ and retry later.",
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
    "Verify the resource exists and you have the correct identifiers.",
  );
}

export function resourceNotFoundError(
  resource: string,
  id: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "no_data",
    `${sanitizeForOutput(resource)} '${sanitizeForOutput(id)}' not found.`,
    `Check the ${sanitizeForOutput(resource)} ID. Use the appropriate list tool to see available resources.`,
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
 * Check if a caught error is a "feature not activated" Stripe API error.
 * Returns a human-readable activation message if so, null otherwise.
 */
export function isFeatureNotActivatedError(error: unknown): string | null {
  if (!(error instanceof ToolExecutionError)) return null;
  const msg = error.message;
  if (msg.includes("not set up to use Issuing") || msg.includes("No such issuing")) {
    return "Stripe Issuing is not activated or the requested Issuing resource does not exist. Enable Issuing at https://dashboard.stripe.com/issuing/overview";
  }
  if (msg.includes("Stripe Tax") && (msg.includes("not yet supported") || msg.includes("isnt yet supported"))) {
    return "Stripe Tax is not yet supported for your country. Contact stripe-tax-support@stripe.com";
  }
  if (msg.includes("not enabled for testmode usage")) {
    return "This Stripe API is not available in test mode. Use a live-mode API key to access this feature";
  }
  if (msg.includes("Unrecognized request URL") && msg.includes("treasury")) {
    return "Stripe Treasury is not activated. Onboard at https://stripe.com/docs/treasury/access";
  }
  if (msg.includes("Unrecognized request URL") && msg.includes("sigma")) {
    return "Stripe Sigma is not available in test mode";
  }
  if (msg.includes("signed up for Connect")) {
    return "Stripe Connect is not activated. Enable it at https://dashboard.stripe.com/connect";
  }
  return null;
}

/**
 * Build a clean "feature not activated" ToolResult instead of throwing.
 */
export function featureNotActivatedResult(
  toolName: string,
  activationMessage: string,
): { content: string; hints: string[] } {
  return {
    content: [
      `${toolName} — feature not activated`,
      "",
      `## Status`,
      `This tool requires a Stripe feature that is not currently enabled on your account.`,
      "",
      `## Activation Required`,
      activationMessage,
      "",
      `## Next Steps`,
      `1. Activate the required feature in your Stripe Dashboard`,
      `2. Re-run this tool after activation`,
    ].join("\n"),
    hints: [
      activationMessage,
      "Some Stripe features require separate activation in the Dashboard before API access is available.",
    ],
  };
}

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
