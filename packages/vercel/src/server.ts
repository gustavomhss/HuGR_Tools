// hugr-vercel MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { VercelClient } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

// Optional BYOK headers for the incident tools' cross-system joins (Cloudflare edge + Datadog app errors).
const INCIDENT_PROVIDER_HEADERS = ["CF-API-TOKEN", "DD-API-KEY", "DD-APPLICATION-KEY", "DD-SITE"];

// BYOK: each caller brings their OWN Vercel token per request, via the
// VERCEL-API-TOKEN header. There is deliberately NO env-key fallback — a
// worker-stored token would serve your Vercel data to every
// authenticated user, so a missing header fails closed instead.
const identity = hugrAuthIdentity({
  headerName: "Authorization",
  providerTokenHeader: "VERCEL-API-TOKEN",
  // CF/DD headers are optional: absent => incident tools run degraded and say so (never read from worker env).
  providerHeaders: INCIDENT_PROVIDER_HEADERS,
});

export const server = createServer<VercelClient>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  corsHeaders: ["VERCEL-API-TOKEN", ...INCIDENT_PROVIDER_HEADERS],
  preAuthGate: true, // per-IP pre-auth flood ceiling (300/60s) before the auth/introspect cost
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (user) => {
    const apiToken = (user.extras as { providerToken?: string } | undefined)?.providerToken;
    if (!apiToken) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Vercel credentials.",
        "Include a 'VERCEL-API-TOKEN' request header.",
      );
    }
    return new VercelClient({ apiToken });
  },
});

export const { handleRequest, listTools } = server;

const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 40,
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
