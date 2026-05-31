// Tool error taxonomy — provider-agnostic.
// INVARIANT: handleError() never throws; it always returns a ToolError.

export type ErrorCode =
  | "auth_missing"
  | "auth_invalid"
  | "auth_failed"
  | "auth_expired"
  | "forbidden"
  | "tier_restricted"
  | "rate_limited"
  | "no_data"
  | "not_found"
  | "zone_not_found"
  | "invalid_params"
  | "provider_error"
  | "internal";

export interface ToolError {
  error: ErrorCode;
  message: string;
  hint: string;
  suggestions?: string[];
}

export class ToolExecutionError extends Error {
  constructor(
    // Typed as string so that packages can use domain-specific codes (e.g.
    // "validation_error", "zone_not_found") without being restricted to the
    // kernel ErrorCode union.  The kernel instanceof check is the identity fix —
    // the code value flows through to ToolError.error which per-package types
    // define as string anyway.
    public readonly code: string,
    message: string,
    public readonly hint: string,
    public readonly suggestions?: string[],
  ) {
    super(message);
    this.name = "ToolExecutionError";
  }
}

export function handleError(err: unknown): ToolError {
  if (err instanceof ToolExecutionError) {
    return {
      error: err.code as ErrorCode,
      message: err.message,
      hint: err.hint,
      suggestions: err.suggestions,
    };
  }

  if (err instanceof Error) {
    // Rate limiting
    if (err.message.includes("429") || err.message.toLowerCase().includes("rate limit")) {
      return {
        error: "rate_limited",
        message: "API rate limit exceeded.",
        hint: "Wait a moment and retry.",
      };
    }

    // Unauthorized
    if (err.message.includes("401") || err.message.toLowerCase().includes("unauthorized")) {
      return {
        error: "auth_failed",
        message: "API authentication failed.",
        hint: "Check your API token and try again.",
      };
    }

    // Forbidden
    if (err.message.includes("403") || err.message.toLowerCase().includes("forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by API.",
        hint: "Your token may lack permissions for this operation.",
      };
    }

    // No data
    if (err.message.toLowerCase().includes("no data") || err.message.toLowerCase().includes("not found")) {
      return {
        error: "no_data",
        message: err.message,
        hint: "Verify the resource exists and your parameters are correct.",
      };
    }

    // Provider / server errors (5xx)
    if (/\b5\d{2}\b/.test(err.message)) {
      return {
        error: "provider_error",
        message: "API returned a server error.",
        hint: "This is a provider-side issue. Retry later.",
      };
    }
  }

  // Catch-all — never expose internals
  return {
    error: "internal",
    message: "An unexpected error occurred.",
    hint: "Please retry. If the issue persists, check your parameters.",
  };
}
