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
  buildProvider: (user, env) => {
    const headerToken = (user.extras as { providerToken?: string } | undefined)?.providerToken;
    const envToken = typeof env["CLOUDFLARE_API_TOKEN"] === "string"
      ? (env["CLOUDFLARE_API_TOKEN"] as string)
      : undefined;
    const apiToken = headerToken ?? envToken;
    if (!apiToken) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Cloudflare API token.",
        "Include 'CF-API-TOKEN: <your-cloudflare-token>' header or set CLOUDFLARE_API_TOKEN env var.",
      );
    }
    // Optional base-URL override. Point CLOUDFLARE_API_BASE at the a credential proxy
    // (https://api.example.com) and pass a `hugrw_` masked token to route through
    // the zero-knowledge credential proxy; unset → api.cloudflare.com/client/v4.
    // (The wallet ref's upstream_url must carry the /client/v4 path prefix.)
    const apiBase = typeof env["CLOUDFLARE_API_BASE"] === "string" ? (env["CLOUDFLARE_API_BASE"] as string) : undefined;
    return new CloudflareClient({ apiToken, apiBase });
  },
  corsHeaders: ["CF-API-TOKEN"],
});

export const { handleRequest, listTools } = server;

export const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 84,
});
