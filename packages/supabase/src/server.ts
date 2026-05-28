// hugr-supabase MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { SupabaseManagementClient, GoTrueAdminClient, type SupabaseProvider } from "./adapter/index.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
});

export const server = createServer<SupabaseProvider>({
  name: MCP_SERVER_NAME,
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
