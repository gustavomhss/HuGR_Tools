// hugr-cloudflare MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.
// Identity is provider-agnostic (today: inline JWT; tomorrow: a host's the introspection endpoint).

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { CloudflareClient } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

const identity = hugrAuthIdentity({
  headerName: "Authorization",
  providerTokenHeader: "CF-API-TOKEN",
});

export const server = createServer<CloudflareClient>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (user) => {
    // PURE BYOK (fail-closed): the Cloudflare token MUST arrive per-request via the
    // CF-API-TOKEN header (surfaced as user.extras.providerToken). No env fallback —
    // in a multi-tenant worker an env key would silently leak the OPERATOR's data to
    // any caller who forgot the header.
    const apiToken = (user.extras as { providerToken?: string } | undefined)?.providerToken;
    if (!apiToken) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Cloudflare API token.",
        "Include 'CF-API-TOKEN: <your-cloudflare-token>' header.",
      );
    }
    return new CloudflareClient({ apiToken });
  },
  corsHeaders: ["CF-API-TOKEN"],
});

export const { handleRequest, listTools } = server;

export const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 84,
});
