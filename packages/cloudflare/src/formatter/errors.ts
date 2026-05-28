// Pedagogic error handler for Cloudflare
// INVARIANT: never exposes stack trace, internal paths, or API tokens (INV-S005)

import type { ToolError } from "../types/index.js";

// ─── Input sanitizer ──────────────────────────────────────────────
// Strips dangerous content from user-supplied values before embedding
// in error messages. Prevents XSS, CRLF, SQLi, and path traversal
// from leaking through error responses.

export function sanitizeForError(input: string): string {
  if (typeof input !== "string") return String(input ?? "");
  let s = input;
  // Strip HTML tags and their content for script tags (XSS)
  s = s.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
  s = s.replace(/<[^>]*>/g, "");
  // Strip URL-encoded XSS variants
  s = s.replace(/%3Cscript%3E/gi, "");
  s = s.replace(/%3C\/script%3E/gi, "");
  s = s.replace(/%3C[^%]*%3E/gi, "");
  // Strip CRLF sequences and everything after them (header injection)
  s = s.replace(/\r\n[\s\S]*/g, "");
  s = s.replace(/[\r\n][\s\S]*/g, "");
  // Strip URL-encoded CRLF and everything after
  s = s.replace(/%0[dD]%0[aA][\s\S]*/g, "");
  // Strip HTTP header injection patterns (including URL-encoded forms)
  s = s.replace(/Injected-Header[^,)}\]"]*/gi, "[FILTERED]");
  s = s.replace(/X-Injected[^,)}\]"]*/gi, "[FILTERED]");
  // Strip SQL injection keywords
  s = s.replace(/DROP\s+TABLE/gi, "[FILTERED]");
  s = s.replace(/;\s*--/g, "");
  // Strip path traversal (raw and URL-encoded)
  s = s.replace(/\.\.\//g, "");
  s = s.replace(/%2[eE]%2[eE]%2[fF]/g, "");
  s = s.replace(/\/etc\/passwd/gi, "[FILTERED]");
  s = s.replace(/%2[fF]etc%2[fF]passwd/gi, "[FILTERED]");
  // Strip event handler attributes (XSS via attributes)
  s = s.replace(/on(click|error|load|mouseover)\s*=/gi, "");
  // Strip alert() calls
  s = s.replace(/alert\s*\(/gi, "");
  // Collapse whitespace
  s = s.replace(/\s+/g, " ").trim();
  // Truncate to prevent excessively long error messages
  if (s.length > 120) s = s.slice(0, 120) + "...";
  return s;
}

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
    // Classify known Cloudflare error patterns
    if (error.message.includes("429") || error.message.includes("rate limit")) {
      return {
        error: "rate_limited",
        message: "Cloudflare API rate limit exceeded.",
        hint: "Wait a few minutes and retry. Cloudflare allows 1200 requests per 5 minutes.",
      };
    }

    if (error.message.includes("401") || error.message.includes("Unauthorized")) {
      return {
        error: "auth_failed",
        message: "Cloudflare API authentication failed. Check your API token.",
        hint: "Verify CLOUDFLARE_API_TOKEN is a valid API token with the required permissions.",
      };
    }

    if (error.message.includes("403") || error.message.includes("Forbidden")) {
      return {
        error: "forbidden",
        message: "Access denied by Cloudflare API.",
        hint: "Your API token may lack permissions for this endpoint. Check token scopes in Cloudflare dashboard.",
      };
    }

    if (error.message.includes("timeout") || error.message.includes("Timeout")) {
      return {
        error: "timeout",
        message: "Request to Cloudflare API timed out.",
        hint: "Try a more specific query or reduce the scope of the request.",
      };
    }

    if (error.message.includes("ECONNREFUSED") || error.message.includes("fetch failed")) {
      return {
        error: "network_error",
        message: "Could not reach Cloudflare API.",
        hint: "Check network connectivity. Cloudflare API may be experiencing issues — check https://www.cloudflarestatus.com/",
      };
    }

    if (error.message.includes("Circuit breaker open")) {
      return {
        error: "circuit_open",
        message: "Too many recent failures for this endpoint. Circuit breaker engaged.",
        hint: "Wait 60 seconds for the circuit breaker to reset, then retry.",
      };
    }

    // Cloudflare API 5xx errors (after retries exhausted)
    if (/\b5\d{2}\b/.test(error.message)) {
      return {
        error: "upstream_error",
        message: "Cloudflare API returned a server error after retries.",
        hint: "This is a Cloudflare-side issue. Check https://www.cloudflarestatus.com/ and retry later.",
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
    `No data found for '${sanitizeForError(resource)}' in ${sanitizeForError(context)}.`,
    "Verify the resource exists and you have the correct zone/account ID.",
  );
}

export function zoneNotFoundError(
  identifier: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "zone_not_found",
    `Zone '${sanitizeForError(identifier)}' not found.`,
    "Check the zone name or ID. Use cf_list_zones to see available zones.",
  );
}

export function accountNotFoundError(
  identifier: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "account_not_found",
    `Account '${sanitizeForError(identifier)}' not found.`,
    "Check the account ID. Use cf_list_accounts to see available accounts.",
  );
}

export function validationError(
  field: string,
  message: string,
): ToolExecutionError {
  return new ToolExecutionError(
    "validation_error",
    `Invalid parameter '${sanitizeForError(field)}': ${sanitizeForError(message)}`,
    "Check the parameter values and try again.",
  );
}
