// network server — 14 tools, thin createServer over @hugr/kernel.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { CloudflareClient } from "../adapter/client.js";
import { MCP_SERVER_VERSION } from "../constants.js";
import { toolByName } from "../manifest.js";

const TOOL_NAMES = [
  "cf_address_map_audit",
  "cf_cloud_onramp_discovery",
  "cf_connectivity_investigation",
  "cf_dex_baseline_assessment",
  "cf_emergency_network_triage",
  "cf_fleet_version_compliance",
  "cf_incident_triage",
  "cf_interconnect_capacity_review",
  "cf_network_infrastructure_assessment",
  "cf_pcap_traffic_investigation",
  "cf_pool_topology_audit",
  "cf_prefix_onboarding_readiness",
  "cf_site_onboarding_assessment",
  "cf_spectrum_proxy_audit",
] as const;

const tools = TOOL_NAMES.map((n) => toolByName[n]).filter((t): t is NonNullable<typeof t> => Boolean(t));

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
  providerTokenHeader: "CF-API-TOKEN",
  trialGating: true,
});

export const networkServer = createServer<CloudflareClient>({
  name: "hugr-cloudflare-network",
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

export const { handleRequest, listTools } = networkServer;
