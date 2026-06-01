// hugr-vercel MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { VercelClient } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

const identity = hugrAuthIdentity({
  headerName: "Authorization",
});

export const server = createServer<VercelClient>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (_user, env) => {
    const token = typeof env["VERCEL_TOKEN"] === "string" ? (env["VERCEL_TOKEN"] as string) : undefined;
    if (!token) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Vercel API token.",
        "Set VERCEL_TOKEN env var.",
      );
    }
    // Optional base-URL override. Point VERCEL_API_BASE at the a credential proxy
    // (https://api.example.com) and pass a `hugrw_` masked token as VERCEL_TOKEN
    // to route through the zero-knowledge credential proxy; unset → api.vercel.com.
    const apiBase = typeof env["VERCEL_API_BASE"] === "string" ? (env["VERCEL_API_BASE"] as string) : undefined;
    return new VercelClient({ apiToken: token, apiBase });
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
