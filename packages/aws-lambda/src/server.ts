import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { createAwsClient, type LambdaProvider } from "./adapter/client.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { tools } from "./manifest.js";

// BYOK: each caller brings their OWN AWS credentials per request, via headers.
// There is deliberately NO env-key fallback and NO AWS default credential chain —
// a worker-stored key (or your machine/IAM-role creds) would serve the
// your AWS Lambda data to every authenticated user, so missing required
// credentials fail closed instead. The SDK signs SigV4 with the caller's creds.
const identity = hugrAuthIdentity({
  headerName: "Authorization",
  providerHeaders: ["AWS-ACCESS-KEY-ID", "AWS-SECRET-ACCESS-KEY", "AWS-REGION", "AWS-SESSION-TOKEN"],
});

export const server = createServer<LambdaProvider>({
  name: MCP_SERVER_NAME,
  corsOrigins: [],
  corsHeaders: ["AWS-ACCESS-KEY-ID", "AWS-SECRET-ACCESS-KEY", "AWS-REGION", "AWS-SESSION-TOKEN"],
  preAuthGate: true, // per-IP pre-auth flood ceiling (300/60s) before the auth/introspect cost
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (user) => {
    const h = (user.extras as { providerHeaders?: Record<string, string> } | undefined)?.providerHeaders ?? {};
    const accessKeyId = h["AWS-ACCESS-KEY-ID"];
    const secretAccessKey = h["AWS-SECRET-ACCESS-KEY"];
    const region = h["AWS-REGION"];
    if (!accessKeyId || !secretAccessKey || !region) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing AWS credentials.",
        "Include 'AWS-ACCESS-KEY-ID', 'AWS-SECRET-ACCESS-KEY' and 'AWS-REGION' request headers (and 'AWS-SESSION-TOKEN' for temporary credentials).",
      );
    }
    const sessionToken = h["AWS-SESSION-TOKEN"] || undefined;
    // Pass the caller's creds explicitly so the SDK never reaches for the your
    // default credential chain (env vars, ~/.aws, IAM role, SSO).
    return createAwsClient({ region, accessKeyId, secretAccessKey, sessionToken });
  },
});

export const { handleRequest, listTools } = server;

const health = createHealthHandler({
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  toolCount: 15,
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
