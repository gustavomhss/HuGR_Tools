// workers server — 14 tools, thin createServer over @hugr/kernel.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { CloudflareClient } from "../adapter/client.js";
import { MCP_SERVER_VERSION } from "../constants.js";
import { toolByName } from "../manifest.js";

const TOOL_NAMES = [
  "cf_build_pipeline_investigation",
  "cf_crawl_failure_diagnosis",
  "cf_deployment_readiness_check",
  "cf_embedding_readiness_check",
  "cf_extraction_method_evaluation",
  "cf_gateway_operations_audit",
  "cf_hyperdrive_performance_audit",
  "cf_model_catalog_explorer",
  "cf_pipeline_infrastructure_survey",
  "cf_platform_incident_triage",
  "cf_rag_deployment_monitor",
  "cf_search_relevance_diagnosis",
  "cf_vector_index_audit",
  "cf_worker_dependency_diagnosis",
] as const;

const tools = TOOL_NAMES.map((n) => toolByName[n]).filter((t): t is NonNullable<typeof t> => Boolean(t));

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
  providerTokenHeader: "CF-API-TOKEN",
  trialGating: true,
});

export const workersServer = createServer<CloudflareClient>({
  name: "hugr-cloudflare-workers",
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
      throw new ToolExecutionError("auth_missing", "Missing Cloudflare API token.", "Include 'CF-API-TOKEN' header or set CLOUDFLARE_API_TOKEN env var.");
    }
    return new CloudflareClient({ apiToken });
  },
  corsHeaders: ["CF-API-TOKEN"],
});

export const { handleRequest, listTools } = workersServer;
