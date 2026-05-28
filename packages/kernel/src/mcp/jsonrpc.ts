// JSON-RPC helpers — response builder and error code mapping.

import type { ToolError } from "../formatter/errors.js";
import { corsJsonHeaders } from "./cors.js";

export function jsonResponse(data: unknown, status: number = 200, extraCorsHeaders?: string[]): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsJsonHeaders(extraCorsHeaders),
  });
}

export function errorStatusCode(toolError: ToolError): number {
  switch (toolError.error) {
    case "auth_missing":
    case "auth_invalid":
    case "auth_failed":
      return 401;
    case "forbidden":
    case "tier_restricted":
      return 403;
    case "rate_limited":
      return 429;
    default:
      return 400;
  }
}
