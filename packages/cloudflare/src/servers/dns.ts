// DNS & Zones server — 12 tools
// Covers: DNS records, zones, migration, email auth, SSL, page speed,
// waiting rooms, tenant hostnames, Web3 gateways, Zaraz

import { createServer } from "../server-factory.js";

// --- Handler imports ---
import { zoneReadinessCheckHandler } from "../tools/tl_zone_readiness_check/handler.js";
import { dnsIncidentTriageHandler } from "../tools/tl_dns_incident_triage/handler.js";
import { dnsMigrationValidationHandler } from "../tools/tl_dns_migration_validation/handler.js";
import { emailAuthRemediationHandler } from "../tools/tl_email_auth_remediation/handler.js";
import { emailForwardingVerificationHandler } from "../tools/tl_email_forwarding_verification/handler.js";
import { domainPortfolioAuditHandler } from "../tools/tl_domain_portfolio_audit/handler.js";
import { pageSpeedBaselineHandler } from "../tools/tl_page_speed_baseline/handler.js";
import { waitingRoomReadinessHandler } from "../tools/tl_waiting_room_readiness/handler.js";
import { sslValidationDiagnosisHandler } from "../tools/tl_ssl_validation_diagnosis/handler.js";
import { tenantHostnameReadinessHandler } from "../tools/tl_tenant_hostname_readiness/handler.js";
import { web3GatewayReadinessHandler } from "../tools/tl_web3_gateway_readiness/handler.js";
import { zarazMigrationReadinessHandler } from "../tools/tl_zaraz_migration_readiness/handler.js";

// --- Schema imports ---
import { ZoneReadinessCheckInput } from "../tools/tl_zone_readiness_check/schema.js";
import { DnsIncidentTriageInput } from "../tools/tl_dns_incident_triage/schema.js";
import { DnsMigrationValidationInput } from "../tools/tl_dns_migration_validation/schema.js";
import { EmailAuthRemediationInput } from "../tools/tl_email_auth_remediation/schema.js";
import { EmailForwardingVerificationInput } from "../tools/tl_email_forwarding_verification/schema.js";
import { DomainPortfolioAuditInput } from "../tools/tl_domain_portfolio_audit/schema.js";
import { PageSpeedBaselineInput } from "../tools/tl_page_speed_baseline/schema.js";
import { WaitingRoomReadinessInput } from "../tools/tl_waiting_room_readiness/schema.js";
import { SslValidationDiagnosisInput } from "../tools/tl_ssl_validation_diagnosis/schema.js";
import { TenantHostnameReadinessInput } from "../tools/tl_tenant_hostname_readiness/schema.js";
import { Web3GatewayReadinessInput } from "../tools/tl_web3_gateway_readiness/schema.js";
import { ZarazMigrationReadinessInput } from "../tools/tl_zaraz_migration_readiness/schema.js";

// --- Description imports ---
import { TOOL_DESCRIPTIONS } from "../tools/descriptions.js";

const tools = {
  cf_zone_readiness_check: zoneReadinessCheckHandler,
  cf_dns_incident_triage: dnsIncidentTriageHandler,
  cf_dns_migration_validation: dnsMigrationValidationHandler,
  cf_email_auth_remediation: emailAuthRemediationHandler,
  cf_email_forwarding_verification: emailForwardingVerificationHandler,
  cf_domain_portfolio_audit: domainPortfolioAuditHandler,
  cf_page_speed_baseline: pageSpeedBaselineHandler,
  cf_waiting_room_readiness: waitingRoomReadinessHandler,
  cf_ssl_validation_diagnosis: sslValidationDiagnosisHandler,
  cf_tenant_hostname_readiness: tenantHostnameReadinessHandler,
  cf_web3_gateway_readiness: web3GatewayReadinessHandler,
  cf_zaraz_migration_readiness: zarazMigrationReadinessHandler,
} as const;

const schemas = {
  cf_zone_readiness_check: ZoneReadinessCheckInput,
  cf_dns_incident_triage: DnsIncidentTriageInput,
  cf_dns_migration_validation: DnsMigrationValidationInput,
  cf_email_auth_remediation: EmailAuthRemediationInput,
  cf_email_forwarding_verification: EmailForwardingVerificationInput,
  cf_domain_portfolio_audit: DomainPortfolioAuditInput,
  cf_page_speed_baseline: PageSpeedBaselineInput,
  cf_waiting_room_readiness: WaitingRoomReadinessInput,
  cf_ssl_validation_diagnosis: SslValidationDiagnosisInput,
  cf_tenant_hostname_readiness: TenantHostnameReadinessInput,
  cf_web3_gateway_readiness: Web3GatewayReadinessInput,
  cf_zaraz_migration_readiness: ZarazMigrationReadinessInput,
} as const;

const toolNames = Object.keys(tools) as Array<keyof typeof tools>;
const descriptions: Record<string, string> = {};
for (const name of toolNames) {
  descriptions[name] = TOOL_DESCRIPTIONS[name];
}

export const dnsServer = createServer({
  name: "hugr-cloudflare-dns",
  tools,
  schemas,
  descriptions,
});

export const { handleRequest, listTools } = dnsServer;
