// hugr-supabase MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { SupabaseManagementClient, GoTrueAdminClient, type SupabaseProvider } from "./adapter/index.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";
import { CROSS_SYSTEM_HEADERS } from "@hugr-datadog/shared/incident/protocol";

// BYOK: each caller brings their OWN Supabase credentials per request, via headers.
// There is deliberately NO env-key fallback — a worker-stored token would serve the
// your Supabase data to every authenticated user, so a missing required header
// fails closed instead. SUPABASE-ACCESS-TOKEN (the management PAT) is REQUIRED; it is
// used by every management-plane tool. The data-plane project_ref is supplied per tool
// call via tool arguments, so it is NOT a required header. SUPABASE-PROJECT-REF and
// SUPABASE-SERVICE-ROLE-KEY are OPTIONAL headers used only to build the GoTrue Admin
// client (data-plane auth API); the GoTrue client is constructed only when BOTH are
// present — gotrue tools fail closed otherwise.
// Optional cross-system join (incident tools): the caller may also send its OWN
// Cloudflare / Datadog credentials; absent headers just degrade the join.
const BYOK_HEADERS = ["SUPABASE-ACCESS-TOKEN", "SUPABASE-PROJECT-REF", "SUPABASE-SERVICE-ROLE-KEY", ...CROSS_SYSTEM_HEADERS];

const identity = hugrAuthIdentity({
  headerName: "Authorization",
  providerHeaders: BYOK_HEADERS,
});

export const server = createServer<SupabaseProvider>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  corsHeaders: BYOK_HEADERS,
  preAuthGate: true, // per-IP pre-auth flood ceiling (300/60s) before the auth/introspect cost
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (user) => {
    const h = (user.extras as { providerHeaders?: Record<string, string> } | undefined)?.providerHeaders ?? {};
    const token = h["SUPABASE-ACCESS-TOKEN"];
    if (!token) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Supabase credentials.",
        "Include a 'SUPABASE-ACCESS-TOKEN' request header (your Supabase management access token).",
      );
    }
    const supabase = new SupabaseManagementClient({ apiToken: token });
    const projectRef = h["SUPABASE-PROJECT-REF"] || undefined;
    const serviceRoleKey = h["SUPABASE-SERVICE-ROLE-KEY"] || undefined;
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
