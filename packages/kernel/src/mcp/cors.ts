// CORS helpers — provider-agnostic.
// Supports wildcard ("*") and explicit origin allow-lists.
//
// Backward-compatibility note: corsResponse() and corsJsonHeaders() retain their
// original signatures so that jsonrpc.ts (which is out of this WP's scope) continues
// to compile without modification. New origin-aware variants are named explicitly.

const DEFAULT_ALLOW_HEADERS = ["Content-Type", "Authorization"];

function buildAllowHeaders(extra?: string[]): string {
  const all = extra ? [...DEFAULT_ALLOW_HEADERS, ...extra] : DEFAULT_ALLOW_HEADERS;
  return all.join(", ");
}

// ── Legacy signatures (kept for jsonrpc.ts backward compat) ──────────────────

/**
 * Returns a CORS preflight response (204) using wildcard origin.
 * Used by `jsonrpc.ts` internally. For origin-aware logic use `corsPreflightResponse`.
 *
 * @param extraHeaders - Additional headers to allow beyond Content-Type/Authorization.
 */
export function corsResponse(extraHeaders?: string[]): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": buildAllowHeaders(extraHeaders),
      "Access-Control-Max-Age": "86400",
    },
  });
}

/**
 * Returns CORS JSON headers using wildcard origin.
 * Used by `jsonrpc.ts` internally. For origin-aware logic use `corsOriginHeaders`.
 *
 * @param extraHeaders - Additional headers to allow beyond Content-Type/Authorization.
 */
export function corsJsonHeaders(extraHeaders?: string[]): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": buildAllowHeaders(extraHeaders),
  };
}

// ── Origin-aware API (used by server.ts) ─────────────────────────────────────

/**
 * Resolves the effective `Access-Control-Allow-Origin` value for a request.
 *
 * - `"*"` → always returns `"*"` (development default).
 * - `string[]` → reflects the request `Origin` header if it is in the allow-list;
 *   returns `null` when the origin is not allowed (caller must return 403).
 *
 * @param requestOrigin - The value of the incoming `Origin` request header, or null.
 * @param corsOrigins   - The configured allow-list or `"*"`.
 * @returns The value for `Access-Control-Allow-Origin`, or `null` to reject.
 */
export function resolveOrigin(
  requestOrigin: string | null,
  corsOrigins: string[] | "*",
): string | null {
  if (corsOrigins === "*") return "*";
  if (!requestOrigin) return null;
  return (corsOrigins as string[]).includes(requestOrigin) ? requestOrigin : null;
}

/**
 * Emits a startup warning when `corsOrigins` is `"*"` in a production-like environment.
 *
 * @param corsOrigins   - Configured origins.
 * @param isProduction  - Whether the host considers this a production environment.
 */
export function warnIfWildcardInProduction(
  corsOrigins: string[] | "*",
  isProduction: boolean,
): void {
  if (corsOrigins === "*" && isProduction) {
    console.warn(
      "[hugr/kernel] WARNING: corsOrigins is \"*\" in a production environment. " +
      "Set an explicit allow-list (e.g. corsOrigins: [\"https://yourapp.com\"]) " +
      "to prevent cross-origin requests from untrusted origins.",
    );
  }
}

/**
 * Returns a CORS preflight response (204) with origin-list awareness.
 * Returns 403 when the request origin is not in the allow-list.
 *
 * @param requestOrigin - The `Origin` header from the incoming OPTIONS request, or null.
 * @param corsOrigins   - Allowed origins (`"*"` or an explicit list).
 * @param extraHeaders  - Additional headers beyond Content-Type/Authorization.
 */
export function corsPreflightResponse(
  requestOrigin: string | null,
  corsOrigins: string[] | "*",
  extraHeaders?: string[],
): Response {
  const allowOrigin = resolveOrigin(requestOrigin, corsOrigins);
  if (allowOrigin === null) {
    return new Response(null, { status: 403 });
  }
  const headers: Record<string, string> = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": buildAllowHeaders(extraHeaders),
    "Access-Control-Max-Age": "86400",
  };
  if (allowOrigin !== "*") {
    headers["Vary"] = "Origin";
  }
  return new Response(null, { status: 204, headers });
}

/**
 * Returns CORS headers for a regular JSON response, with origin-list awareness.
 * When the origin is blocked, CORS headers are omitted (no Allow-Origin set).
 *
 * @param requestOrigin - The `Origin` header from the incoming request, or null.
 * @param corsOrigins   - Allowed origins (`"*"` or an explicit list).
 * @param extraHeaders  - Additional headers beyond Content-Type/Authorization.
 */
export function corsOriginHeaders(
  requestOrigin: string | null,
  corsOrigins: string[] | "*",
  extraHeaders?: string[],
): Record<string, string> {
  const allowOrigin = resolveOrigin(requestOrigin, corsOrigins);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (allowOrigin !== null) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = buildAllowHeaders(extraHeaders);
    if (allowOrigin !== "*") {
      headers["Vary"] = "Origin";
    }
  }
  return headers;
}
