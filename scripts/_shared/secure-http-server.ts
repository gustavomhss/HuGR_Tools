/**
 * scripts/_shared/secure-http-server.ts
 *
 * DRY helper: apply slow-loris mitigations to any Node http.Server used
 * in dev/integration/test harnesses.
 *
 * Background (F-CHAOS-01):
 *   Node.js http.createServer has no request-body timeout by default, making
 *   it susceptible to slow-loris attacks in direct Node deployments. In
 *   production (Cloudflare Workers) the platform enforces its own connection
 *   limits, so this does not affect deployed Workers. It does affect:
 *     - The load-test worker-host (scripts/load-test/worker-host.ts)
 *     - The load-test subprocess helper (scripts/load-test/lib/host.ts → worker-host)
 *     - The obs-bench in-process host (scripts/obs-bench/host.ts) [no HTTP server]
 *     - The mcp-conformance host (scripts/mcp-conformance/host.ts)
 *     - The security-bench host (scripts/security-bench/security-host.ts)
 *
 * Usage:
 *   import http from "node:http";
 *   import { applySecureTimeouts } from "../_shared/secure-http-server.js";
 *
 *   const server = http.createServer(handler);
 *   applySecureTimeouts(server);          // uses defaults
 *   applySecureTimeouts(server, { headersTimeoutMs: 5_000, requestTimeoutMs: 10_000 });
 *
 * Env-var override:
 *   REQUEST_TIMEOUT_MS — overrides requestTimeoutMs when set and > 0.
 *   HEADERS_TIMEOUT_MS — overrides headersTimeoutMs when set and > 0.
 */

import type http from "node:http";

export interface SecureTimeoutOptions {
  /** How long (ms) to wait for request headers to arrive. Default: 15_000. */
  headersTimeoutMs?: number;
  /** How long (ms) to wait for the full request body. Default: 10_000. */
  requestTimeoutMs?: number;
}

/**
 * Apply slow-loris mitigations to an existing Node http.Server.
 *
 * Sets `server.headersTimeout` and `server.requestTimeout` using the provided
 * options (or defaults), overridden by REQUEST_TIMEOUT_MS / HEADERS_TIMEOUT_MS
 * environment variables when present and > 0.
 *
 * Call this immediately after `http.createServer(...)`, before `server.listen(...)`.
 */
export function applySecureTimeouts(
  server: http.Server,
  opts: SecureTimeoutOptions = {},
): void {
  const envHeaders = parseInt(
    (globalThis as { process?: { env?: Record<string, string> } }).process?.env?.["HEADERS_TIMEOUT_MS"] ?? "0",
    10,
  );
  const envRequest = parseInt(
    (globalThis as { process?: { env?: Record<string, string> } }).process?.env?.["REQUEST_TIMEOUT_MS"] ?? "0",
    10,
  );

  const headersTimeoutMs = envHeaders > 0 ? envHeaders : (opts.headersTimeoutMs ?? 15_000);
  const requestTimeoutMs = envRequest > 0 ? envRequest : (opts.requestTimeoutMs ?? 10_000);

  server.headersTimeout = headersTimeoutMs;
  server.requestTimeout = requestTimeoutMs;
}
