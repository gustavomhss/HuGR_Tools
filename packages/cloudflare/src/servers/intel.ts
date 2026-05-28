// intel server — 13 tools, thin createServer over @hugr/kernel.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { CloudflareClient } from "../adapter/client.js";
import { MCP_SERVER_VERSION } from "../constants.js";
import { toolByName } from "../manifest.js";

const TOOL_NAMES = [
  "cf_abuse_case_investigation",
  "cf_api_endpoint_governance",
  "cf_batch_intelligence_enrichment",
  "cf_bgp_anomaly_investigation",
  "cf_campaign_ioc_investigation",
  "cf_log_destination_readiness",
  "cf_performance_regression_analysis",
  "cf_phishing_takedown",
  "cf_provider_outage_diagnosis",
  "cf_rfi_scoping",
  "cf_strategic_security_report",
  "cf_threat_triage",
  "cf_weekly_threat_landscape",
] as const;

const tools = TOOL_NAMES.map((n) => toolByName[n]).filter((t): t is NonNullable<typeof t> => Boolean(t));

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
  providerTokenHeader: "CF-API-TOKEN",
  trialGating: true,
});

export const intelServer = createServer<CloudflareClient>({
  name: "hugr-cloudflare-intel",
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

export const { handleRequest, listTools } = intelServer;
