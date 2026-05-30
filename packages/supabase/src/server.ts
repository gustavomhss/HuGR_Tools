// hugr-supabase MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { SupabaseManagementClient, GoTrueAdminClient, type SupabaseProvider } from "./adapter/index.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
});

export const server = createServer<SupabaseProvider>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (_user, env) => {
    const token = typeof env["SUPABASE_ACCESS_TOKEN"] === "string"
      ? (env["SUPABASE_ACCESS_TOKEN"] as string)
      : undefined;
    if (!token) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Supabase access token.",
        "Set SUPABASE_ACCESS_TOKEN env var.",
      );
    }
    const supabase = new SupabaseManagementClient({ apiToken: token });
    const projectRef = typeof env["SUPABASE_PROJECT_REF"] === "string"
      ? (env["SUPABASE_PROJECT_REF"] as string)
      : undefined;
    const serviceRoleKey = typeof env["SUPABASE_SERVICE_ROLE_KEY"] === "string"
      ? (env["SUPABASE_SERVICE_ROLE_KEY"] as string)
      : undefined;
    const gotrue = projectRef && serviceRoleKey
      ? new GoTrueAdminClient({ projectRef, serviceRoleKey })
      : undefined;
    return { supabase, gotrue };
  },
});

export const { handleRequest, listTools } = server;

const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 35,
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
