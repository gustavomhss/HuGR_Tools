// platform server — 15 tools, thin createServer over @hugr/kernel.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { CloudflareClient } from "../adapter/client.js";
import { MCP_SERVER_VERSION } from "../constants.js";
import { toolByName } from "../manifest.js";

const TOOL_NAMES = [
  "cf_ai_governance_audit",
  "cf_alert_policy_audit",
  "cf_billing_cost_analysis",
  "cf_broadcast_diagnosis",
  "cf_image_variant_audit",
  "cf_livestream_readiness",
  "cf_meeting_compliance_package",
  "cf_meeting_incident_triage",
  "cf_monetization_health_check",
  "cf_onboarding_readiness_check",
  "cf_org_migration_assessment",
  "cf_resource_catalog_review",
  "cf_resource_sharing_audit",
  "cf_sre_alert_investigation",
  "cf_storage_usage_analysis",
] as const;

const tools = TOOL_NAMES.map((n) => toolByName[n]).filter((t): t is NonNullable<typeof t> => Boolean(t));

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
  providerTokenHeader: "CF-API-TOKEN",
  trialGating: true,
});

export const platformServer = createServer<CloudflareClient>({
  name: "hugr-cloudflare-platform",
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

export const { handleRequest, listTools } = platformServer;
