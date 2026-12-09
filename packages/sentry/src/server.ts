// hugr-sentry MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { SentryClient } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";
import { CROSS_SYSTEM_HEADERS } from "@hugr-datadog/shared/incident/protocol";

// BYOK: each caller brings their OWN Sentry auth token per request, via the
// SENTRY-AUTH-TOKEN header. There is deliberately NO env-key fallback — a
// worker-stored token would serve your Sentry data to every
// authenticated user, so a missing header fails closed instead.
const identity = hugrAuthIdentity({
  headerName: "Authorization",
  providerTokenHeader: "SENTRY-AUTH-TOKEN",
  // Optional cross-system join (incident tools): the caller may also send its OWN
  // Cloudflare / Datadog credentials; absent headers just degrade the join.
  providerHeaders: [...CROSS_SYSTEM_HEADERS],
});

export const server = createServer<SentryClient>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  corsHeaders: ["SENTRY-AUTH-TOKEN", ...CROSS_SYSTEM_HEADERS],
  preAuthGate: true, // per-IP pre-auth flood ceiling (300/60s) before the auth/introspect cost
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (user) => {
    const token = (user.extras as { providerToken?: string } | undefined)?.providerToken;
    if (!token) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Sentry credentials.",
        "Include a 'SENTRY-AUTH-TOKEN' request header.",
      );
    }
    return new SentryClient({ apiToken: token });
  },
});

export const { handleRequest, listTools } = server;

const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 27,
});

async function routedFetch(request: Request, env: unknown, ctx?: unknown): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/healthz" || url.pathname === "/health") {
    return health(request);
  }
  return handleRequest(request, env as Record<string, unknown>);
}

// CF Worker default export — required by wrangler to bind the fetch handler.
export default {
  fetch: routedFetch,
};
