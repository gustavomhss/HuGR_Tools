// security server — 16 tools, thin createServer over @hugr/kernel.

import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { CloudflareClient } from "../adapter/client.js";
import { MCP_SERVER_VERSION } from "../constants.js";
import { toolByName } from "../manifest.js";

const TOOL_NAMES = [
  "cf_access_architecture_landscape",
  "cf_account_security_investigation",
  "cf_bot_defense_tuning",
  "cf_client_side_threat_analysis",
  "cf_credential_leak_assessment",
  "cf_credential_rotation_audit",
  "cf_device_posture_triage",
  "cf_dlp_compliance_mapping",
  "cf_dlp_violation_triage",
  "cf_enrollment_investigation",
  "cf_firewall_effectiveness_audit",
  "cf_gateway_rule_audit",
  "cf_identity_incident_triage",
  "cf_security_posture_audit",
  "cf_waf_incident_triage",
  "cf_waf_rule_investigation",
] as const;

const tools = TOOL_NAMES.map((n) => toolByName[n]).filter((t): t is NonNullable<typeof t> => Boolean(t));

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  devModeEnvKey: "HUGR_DEV_MODE",
  providerTokenHeader: "CF-API-TOKEN",
  trialGating: true,
});

export const securityServer = createServer<CloudflareClient>({
  name: "hugr-cloudflare-security",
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

export const { handleRequest, listTools } = securityServer;
