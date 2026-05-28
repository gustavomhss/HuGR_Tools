// hugr-aws-ml MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { createAwsClient, SageMakerClient } from "./adapter/client.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
});

export const server = createServer<SageMakerClient>({
  name: "hugr-aws-ml",
  version: "1.0.0",
  identity,
  tools,
  buildProvider: (_user, env) => createAwsClient({
    region: typeof env["AWS_REGION"] === "string" ? (env["AWS_REGION"] as string) : undefined,
    accessKeyId: typeof env["AWS_ACCESS_KEY_ID"] === "string" ? (env["AWS_ACCESS_KEY_ID"] as string) : undefined,
    secretAccessKey: typeof env["AWS_SECRET_ACCESS_KEY"] === "string" ? (env["AWS_SECRET_ACCESS_KEY"] as string) : undefined,
    sessionToken: typeof env["AWS_SESSION_TOKEN"] === "string" ? (env["AWS_SESSION_TOKEN"] as string) : undefined,
  }),
});

export const { handleRequest, listTools } = server;
