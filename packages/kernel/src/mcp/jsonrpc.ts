// JSON-RPC helpers — response builder and error code mapping.

import type { ToolError } from "../formatter/errors.js";
import { corsJsonHeaders } from "./cors.js";

/**
 * Build a JSON-RPC response.
 *
 * @param data            - The JSON body.
 * @param status          - HTTP status code (default 200).
 * @param extraCorsHeaders - Extra allowed headers for CORS (added to wildcard baseline).
 * @param originHeaders   - Origin-aware CORS headers that OVERRIDE the default wildcard
 *                          baseline.  Pass the result of `corsOriginHeaders(...)` here when
 *                          the server knows the request origin and its allow-list.
 */
export function jsonResponse(
  data: unknown,
  status: number = 200,
  extraCorsHeaders?: string[],
  originHeaders?: Record<string, string>,
): Response {
  const headers = originHeaders ?? corsJsonHeaders(extraCorsHeaders);
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorStatusCode(toolError: ToolError): number {
  switch (toolError.error) {
    case "auth_missing":
    case "auth_invalid":
    case "auth_failed":
    case "auth_expired":
      return 401;
    case "forbidden":
    case "tier_restricted":
      return 403;
    case "rate_limited":
      return 429;
    case "invalid_params":
      return 400;
    case "not_found":
    case "no_data":
    case "zone_not_found":
      return 404;
    default:
      return 500;
  }
}
