// hugr-sentry MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { SentryClient } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
});

export const server = createServer<SentryClient>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (_user, env) => {
    const token = typeof env["SENTRY_AUTH_TOKEN"] === "string"
      ? (env["SENTRY_AUTH_TOKEN"] as string)
      : undefined;
    if (!token) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Sentry auth token.",
        "Set SENTRY_AUTH_TOKEN env var.",
      );
    }
    return new SentryClient({ apiToken: token });
  },
});

export const { handleRequest, listTools } = server;

// CF Worker default export — required by wrangler to bind the fetch handler.
export default {
  fetch: handleRequest,
};
