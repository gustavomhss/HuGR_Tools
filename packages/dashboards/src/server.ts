// hugr-datadog-dashboards MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { DatadogClient } from "./adapter/client.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
});

export const server = createServer<DatadogClient>({
  name: "hugr-datadog-dashboards",
  version: "1.0.0",
  identity,
  tools,
  buildProvider: (_user, env) => {
    const apiKey = typeof env["DATADOG_API_KEY"] === "string" ? (env["DATADOG_API_KEY"] as string) : undefined;
    const appKey = typeof env["DATADOG_APP_KEY"] === "string" ? (env["DATADOG_APP_KEY"] as string) : undefined;
    if (!apiKey || !appKey) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Datadog credentials.",
        "Set DATADOG_API_KEY and DATADOG_APP_KEY env vars.",
      );
    }
    const site = typeof env["DATADOG_SITE"] === "string" ? (env["DATADOG_SITE"] as string) : undefined;
    return new DatadogClient({ apiKey, appKey, site });
  },
});

export const { handleRequest, listTools } = server;
