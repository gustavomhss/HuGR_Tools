// hugr-aws-data MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { createAwsDataProvider, type AwsDataProvider } from "./adapter/client.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
});

export const server = createServer<AwsDataProvider>({
  name: "hugr-aws-data",
  corsOrigins: [],
  version: "1.0.0",
  identity,
  tools,
  buildProvider: (_user, env) => createAwsDataProvider({
    region: typeof env["AWS_REGION"] === "string" ? (env["AWS_REGION"] as string) : undefined,
    accessKeyId: typeof env["AWS_ACCESS_KEY_ID"] === "string" ? (env["AWS_ACCESS_KEY_ID"] as string) : undefined,
    secretAccessKey: typeof env["AWS_SECRET_ACCESS_KEY"] === "string" ? (env["AWS_SECRET_ACCESS_KEY"] as string) : undefined,
    sessionToken: typeof env["AWS_SESSION_TOKEN"] === "string" ? (env["AWS_SESSION_TOKEN"] as string) : undefined,
  }),
});

export const { handleRequest, listTools } = server;

// CF Worker default export — required by wrangler to bind the fetch handler.
export default {
  fetch: handleRequest,
};
