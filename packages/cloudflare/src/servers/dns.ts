// dns server — 12 tools, thin createServer over @hugr/kernel.

import { createServer } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { CloudflareClient } from "../adapter/client.js";
import { MCP_SERVER_VERSION } from "../constants.js";
import { toolByName } from "../manifest.js";

const TOOL_NAMES = [
  "cf_zone_readiness_check",
  "cf_dns_incident_triage",
  "cf_dns_migration_validation",
  "cf_email_auth_remediation",
  "cf_email_forwarding_verification",
  "cf_domain_portfolio_audit",
  "cf_page_speed_baseline",
  "cf_waiting_room_readiness",
  "cf_ssl_validation_diagnosis",
  "cf_tenant_hostname_readiness",
  "cf_web3_gateway_readiness",
  "cf_zaraz_migration_readiness",
] as const;

const tools = TOOL_NAMES.map((n) => toolByName[n]).filter((t): t is NonNullable<typeof t> => Boolean(t));

const identity = hugrAuthIdentity({
  headerName: "Authorization",
  providerTokenHeader: "CF-API-TOKEN",
});

export const dnsServer = createServer<CloudflareClient>({
  name: "hugr-cloudflare-dns",
  corsOrigins: [],
  version: MCP_SERVER_VERSION,
  identity,
  tools,
  buildProvider: (user) => {
    // PURE BYOK (fail-closed): token must arrive per-request via CF-API-TOKEN header.
    const apiToken = (user.extras as { providerToken?: string } | undefined)?.providerToken;
    if (!apiToken) {
      throw new ToolExecutionError("auth_missing", "Missing Cloudflare API token.", "Include 'CF-API-TOKEN' header.");
    }
    return new CloudflareClient({ apiToken });
  },
  corsHeaders: ["CF-API-TOKEN"],
});

export const { handleRequest, listTools } = dnsServer;
