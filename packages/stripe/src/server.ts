// hugr-stripe MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { StripeClient } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

const identity = hugrAuthIdentity({
  headerName: "Authorization",
});

export const server = createServer<StripeClient>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (_user, env) => {
    const token = typeof env["STRIPE_API_KEY"] === "string" ? (env["STRIPE_API_KEY"] as string) : undefined;
    if (!token) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Stripe API key.",
        "Set STRIPE_API_KEY env var.",
      );
    }
    // Optional base-URL override. Point STRIPE_API_BASE at the a credential proxy
    // (https://api.example.com) and pass a `hugrw_` masked token as STRIPE_API_KEY
    // to route through the zero-knowledge credential proxy; unset → api.stripe.com.
    const apiBase = typeof env["STRIPE_API_BASE"] === "string" ? (env["STRIPE_API_BASE"] as string) : undefined;
    return new StripeClient({ apiToken: token, apiBase });
  },
});

export const { handleRequest, listTools } = server;

const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 50,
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
