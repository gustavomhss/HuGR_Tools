// hugr-aws-security-ext MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { createAwsSecurityExtProvider, type AwsSecurityExtProvider } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
});

export const server = createServer<AwsSecurityExtProvider>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (_user, env) => createAwsSecurityExtProvider({
    region: typeof env["AWS_REGION"] === "string" ? (env["AWS_REGION"] as string) : undefined,
    accessKeyId: typeof env["AWS_ACCESS_KEY_ID"] === "string" ? (env["AWS_ACCESS_KEY_ID"] as string) : undefined,
    secretAccessKey: typeof env["AWS_SECRET_ACCESS_KEY"] === "string" ? (env["AWS_SECRET_ACCESS_KEY"] as string) : undefined,
    sessionToken: typeof env["AWS_SESSION_TOKEN"] === "string" ? (env["AWS_SESSION_TOKEN"] as string) : undefined,
  }),
});

export const { handleRequest, listTools } = server;

const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 8,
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
