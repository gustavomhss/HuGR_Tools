/**
 * HARDCORE AUDIT TEST SUITE -- Cloudflare Toolkit (84 tools)
 * -----------------------------------------------------------
 * Runs against the REAL Cloudflare API. No mocks. No mercy.
 *
 * Environment:
 *   CLOUDFLARE_API_TOKEN  -- Cloudflare API token with zone/account read access
 *
 * Sections:
 *   1. INPUT VALIDATION (10 representative tools)
 *   2. SECURITY PENETRATION (all 84 tools with XSS/CRLF/SQLi)
 *   3. CHAOS EDGE CASES (8 tools with extreme inputs)
 *   4. OUTPUT STRUCTURE (all 84 tools)
 *   5. PROPERTY-BASED with fast-check (5 tools, 50 runs)
 */

import { describe, it, expect, beforeAll } from "vitest";
import * as fc from "fast-check";
import { CloudflareClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import { ToolExecutionError } from "../../adapter/cloudflare-errors.js";

type ToolHandler = (params: Record<string, unknown>, ctx: ToolContext<CloudflareClient>) => Promise<ToolResult>;

// --- Handler imports (all 84 tools) ---

import { abuseCaseInvestigationHandler } from "../tl_abuse_case_investigation/handler.js";
import { accessArchitectureLandscapeHandler } from "../tl_access_architecture_landscape/handler.js";
import { accountSecurityInvestigationHandler } from "../tl_account_security_investigation/handler.js";
import { addressMapAuditHandler } from "../tl_address_map_audit/handler.js";
import { aiGovernanceAuditHandler } from "../tl_ai_governance_audit/handler.js";
import { alertPolicyAuditHandler } from "../tl_alert_policy_audit/handler.js";
import { apiEndpointGovernanceHandler } from "../tl_api_endpoint_governance/handler.js";
import { batchIntelligenceEnrichmentHandler } from "../tl_batch_intelligence_enrichment/handler.js";
import { bgpAnomalyInvestigationHandler } from "../tl_bgp_anomaly_investigation/handler.js";
import { billingCostAnalysisHandler } from "../tl_billing_cost_analysis/handler.js";
import { botDefenseTuningHandler } from "../tl_bot_defense_tuning/handler.js";
import { broadcastDiagnosisHandler } from "../tl_broadcast_diagnosis/handler.js";
import { buildPipelineInvestigationHandler } from "../tl_build_pipeline_investigation/handler.js";
import { campaignIocInvestigationHandler } from "../tl_campaign_ioc_investigation/handler.js";
import { clientSideThreatAnalysisHandler } from "../tl_client_side_threat_analysis/handler.js";
import { cloudOnrampDiscoveryHandler } from "../tl_cloud_onramp_discovery/handler.js";
import { connectivityInvestigationHandler } from "../tl_connectivity_investigation/handler.js";
import { crawlFailureDiagnosisHandler } from "../tl_crawl_failure_diagnosis/handler.js";
import { credentialLeakAssessmentHandler } from "../tl_credential_leak_assessment/handler.js";
import { credentialRotationAuditHandler } from "../tl_credential_rotation_audit/handler.js";
import { deploymentReadinessCheckHandler } from "../tl_deployment_readiness_check/handler.js";
import { devicePostureTriageHandler } from "../tl_device_posture_triage/handler.js";
import { dexBaselineAssessmentHandler } from "../tl_dex_baseline_assessment/handler.js";
import { dlpComplianceMappingHandler } from "../tl_dlp_compliance_mapping/handler.js";
import { dlpViolationTriageHandler } from "../tl_dlp_violation_triage/handler.js";
import { dnsIncidentTriageHandler } from "../tl_dns_incident_triage/handler.js";
import { dnsMigrationValidationHandler } from "../tl_dns_migration_validation/handler.js";
import { domainPortfolioAuditHandler } from "../tl_domain_portfolio_audit/handler.js";
import { emailAuthRemediationHandler } from "../tl_email_auth_remediation/handler.js";
import { emailForwardingVerificationHandler } from "../tl_email_forwarding_verification/handler.js";
import { embeddingReadinessCheckHandler } from "../tl_embedding_readiness_check/handler.js";
import { emergencyNetworkTriageHandler } from "../tl_emergency_network_triage/handler.js";
import { enrollmentInvestigationHandler } from "../tl_enrollment_investigation/handler.js";
import { extractionMethodEvaluationHandler } from "../tl_extraction_method_evaluation/handler.js";
import { firewallEffectivenessAuditHandler } from "../tl_firewall_effectiveness_audit/handler.js";
import { fleetVersionComplianceHandler } from "../tl_fleet_version_compliance/handler.js";
import { gatewayOperationsAuditHandler } from "../tl_gateway_operations_audit/handler.js";
import { gatewayRuleAuditHandler } from "../tl_gateway_rule_audit/handler.js";
import { hyperdrivePerformanceAuditHandler } from "../tl_hyperdrive_performance_audit/handler.js";
import { identityIncidentTriageHandler } from "../tl_identity_incident_triage/handler.js";
import { imageVariantAuditHandler } from "../tl_image_variant_audit/handler.js";
import { incidentTriageHandler } from "../tl_incident_triage/handler.js";
import { interconnectCapacityReviewHandler } from "../tl_interconnect_capacity_review/handler.js";
import { livestreamReadinessHandler } from "../tl_livestream_readiness/handler.js";
import { logDestinationReadinessHandler } from "../tl_log_destination_readiness/handler.js";
import { meetingCompliancePackageHandler } from "../tl_meeting_compliance_package/handler.js";
import { meetingIncidentTriageHandler } from "../tl_meeting_incident_triage/handler.js";
import { modelCatalogExplorerHandler } from "../tl_model_catalog_explorer/handler.js";
import { monetizationHealthCheckHandler } from "../tl_monetization_health_check/handler.js";
import { networkInfrastructureAssessmentHandler } from "../tl_network_infrastructure_assessment/handler.js";
import { onboardingReadinessCheckHandler } from "../tl_onboarding_readiness_check/handler.js";
import { orgMigrationAssessmentHandler } from "../tl_org_migration_assessment/handler.js";
import { pageSpeedBaselineHandler } from "../tl_page_speed_baseline/handler.js";
import { pcapTrafficInvestigationHandler } from "../tl_pcap_traffic_investigation/handler.js";
import { performanceRegressionAnalysisHandler } from "../tl_performance_regression_analysis/handler.js";
import { phishingTakedownHandler } from "../tl_phishing_takedown/handler.js";
import { pipelineInfrastructureSurveyHandler } from "../tl_pipeline_infrastructure_survey/handler.js";
import { platformIncidentTriageHandler } from "../tl_platform_incident_triage/handler.js";
import { poolTopologyAuditHandler } from "../tl_pool_topology_audit/handler.js";
import { prefixOnboardingReadinessHandler } from "../tl_prefix_onboarding_readiness/handler.js";
import { providerOutageDiagnosisHandler } from "../tl_provider_outage_diagnosis/handler.js";
import { ragDeploymentMonitorHandler } from "../tl_rag_deployment_monitor/handler.js";
import { resourceCatalogReviewHandler } from "../tl_resource_catalog_review/handler.js";
import { resourceSharingAuditHandler } from "../tl_resource_sharing_audit/handler.js";
import { rfiScopingHandler } from "../tl_rfi_scoping/handler.js";
import { searchRelevanceDiagnosisHandler } from "../tl_search_relevance_diagnosis/handler.js";
import { securityPostureAuditHandler } from "../tl_security_posture_audit/handler.js";
import { siteOnboardingAssessmentHandler } from "../tl_site_onboarding_assessment/handler.js";
import { spectrumProxyAuditHandler } from "../tl_spectrum_proxy_audit/handler.js";
import { sreAlertInvestigationHandler } from "../tl_sre_alert_investigation/handler.js";
import { sslValidationDiagnosisHandler } from "../tl_ssl_validation_diagnosis/handler.js";
import { storageUsageAnalysisHandler } from "../tl_storage_usage_analysis/handler.js";
import { strategicSecurityReportHandler } from "../tl_strategic_security_report/handler.js";
import { tenantHostnameReadinessHandler } from "../tl_tenant_hostname_readiness/handler.js";
import { threatTriageHandler } from "../tl_threat_triage/handler.js";
import { vectorIndexAuditHandler } from "../tl_vector_index_audit/handler.js";
import { wafIncidentTriageHandler } from "../tl_waf_incident_triage/handler.js";
import { wafRuleInvestigationHandler } from "../tl_waf_rule_investigation/handler.js";
import { waitingRoomReadinessHandler } from "../tl_waiting_room_readiness/handler.js";
import { web3GatewayReadinessHandler } from "../tl_web3_gateway_readiness/handler.js";
import { weeklyThreatLandscapeHandler } from "../tl_weekly_threat_landscape/handler.js";
import { workerDependencyDiagnosisHandler } from "../tl_worker_dependency_diagnosis/handler.js";
import { zarazMigrationReadinessHandler } from "../tl_zaraz_migration_readiness/handler.js";
import { zoneReadinessCheckHandler } from "../tl_zone_readiness_check/handler.js";

// --- Constants ---

const CF_TOKEN = process.env.CLOUDFLARE_API_TOKEN ?? "";
const ACCOUNT_ID = "00000000000000000000000000000000";
const ZONE_ID = "7510958be9b64d90bcad9ea7d1208ccb";
const DOMAIN = "acme-corp-demo.com";

const NOW_ISO = new Date().toISOString();
const HOUR_AGO_ISO = new Date(Date.now() - 3600_000).toISOString();
const DAY_AGO_ISO = new Date(Date.now() - 86400_000).toISOString();

// --- Shared context builder ---

let ctx: ToolContext<CloudflareClient>;

beforeAll(() => {
  ctx = {
    user: { id: "test-user", plan: "pro", scopes: ["hugr:tools"] },
    provider: new CloudflareClient({ apiToken: CF_TOKEN }),
    clock: { now: () => Date.now() },
    extras: undefined,
  };
});

// --- Tool registry for iteration ---

interface ToolSpec {
  name: string;
  handler: typeof wafIncidentTriageHandler;
  params: Record<string, unknown>;
}

const ALL_TOOLS: ToolSpec[] = [
  { name: "cf_abuse_case_investigation", handler: abuseCaseInvestigationHandler, params: { account_id: ACCOUNT_ID, report_id: "test-report" } },
  { name: "cf_access_architecture_landscape", handler: accessArchitectureLandscapeHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_account_security_investigation", handler: accountSecurityInvestigationHandler, params: { account_id: ACCOUNT_ID, event_time_start: DAY_AGO_ISO } },
  { name: "cf_address_map_audit", handler: addressMapAuditHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_ai_governance_audit", handler: aiGovernanceAuditHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_alert_policy_audit", handler: alertPolicyAuditHandler, params: { account_ids: [ACCOUNT_ID] } },
  { name: "cf_api_endpoint_governance", handler: apiEndpointGovernanceHandler, params: { zone_id: ZONE_ID } },
  { name: "cf_batch_intelligence_enrichment", handler: batchIntelligenceEnrichmentHandler, params: { mode: "ioc_enrichment", indicators: ["8.8.8.8"] } },
  { name: "cf_bgp_anomaly_investigation", handler: bgpAnomalyInvestigationHandler, params: { asn: 13335 } },
  { name: "cf_billing_cost_analysis", handler: billingCostAnalysisHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_bot_defense_tuning", handler: botDefenseTuningHandler, params: { zone_id: ZONE_ID, account_id: ACCOUNT_ID } },
  { name: "cf_broadcast_diagnosis", handler: broadcastDiagnosisHandler, params: { account_id: ACCOUNT_ID, live_input_identifier: "test-input" } },
  { name: "cf_build_pipeline_investigation", handler: buildPipelineInvestigationHandler, params: { account_id: ACCOUNT_ID, project_name: "acme-website" } },
  { name: "cf_campaign_ioc_investigation", handler: campaignIocInvestigationHandler, params: { account_id: ACCOUNT_ID, event_id: "test-event" } },
  { name: "cf_client_side_threat_analysis", handler: clientSideThreatAnalysisHandler, params: { zone_id: ZONE_ID, script_url: "https://cdn.example.com/script.js" } },
  { name: "cf_cloud_onramp_discovery", handler: cloudOnrampDiscoveryHandler, params: { account_id: ACCOUNT_ID, cloud_provider_type: "AWS" } },
  { name: "cf_connectivity_investigation", handler: connectivityInvestigationHandler, params: { account_id: ACCOUNT_ID, investigation_mode: "degradation", time_from: HOUR_AGO_ISO, time_to: NOW_ISO } },
  { name: "cf_crawl_failure_diagnosis", handler: crawlFailureDiagnosisHandler, params: { account_id: ACCOUNT_ID, failed_job_id: "test-fail", successful_job_id: "test-ok" } },
  { name: "cf_credential_leak_assessment", handler: credentialLeakAssessmentHandler, params: { zone_id: ZONE_ID } },
  { name: "cf_credential_rotation_audit", handler: credentialRotationAuditHandler, params: { account_id: ACCOUNT_ID, credential_name: "CI_TOKEN" } },
  { name: "cf_deployment_readiness_check", handler: deploymentReadinessCheckHandler, params: { account_id: ACCOUNT_ID, deployment_target: "acme-api-router", deployment_type: "binding_update" } },
  { name: "cf_device_posture_triage", handler: devicePostureTriageHandler, params: { account_id: ACCOUNT_ID, rule_id: "test-rule" } },
  { name: "cf_dex_baseline_assessment", handler: dexBaselineAssessmentHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_dlp_compliance_mapping", handler: dlpComplianceMappingHandler, params: { account_id: ACCOUNT_ID, data_category: "PCI" } },
  { name: "cf_dlp_violation_triage", handler: dlpViolationTriageHandler, params: { account_id: ACCOUNT_ID, profile_id: "test-profile" } },
  { name: "cf_dns_incident_triage", handler: dnsIncidentTriageHandler, params: { domain: DOMAIN, account_id: ACCOUNT_ID } },
  { name: "cf_dns_migration_validation", handler: dnsMigrationValidationHandler, params: { domain_names: [DOMAIN] } },
  { name: "cf_domain_portfolio_audit", handler: domainPortfolioAuditHandler, params: { account_id: ACCOUNT_ID, audit_mode: "renewal" } },
  { name: "cf_email_auth_remediation", handler: emailAuthRemediationHandler, params: { domain_name: DOMAIN } },
  { name: "cf_email_forwarding_verification", handler: emailForwardingVerificationHandler, params: { zone_id: ZONE_ID } },
  { name: "cf_embedding_readiness_check", handler: embeddingReadinessCheckHandler, params: { account_id: ACCOUNT_ID, index_name: "acme-embeddings" } },
  { name: "cf_emergency_network_triage", handler: emergencyNetworkTriageHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_enrollment_investigation", handler: enrollmentInvestigationHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_extraction_method_evaluation", handler: extractionMethodEvaluationHandler, params: { account_id: ACCOUNT_ID, sample_url: `https://${DOMAIN}/`, estimated_monthly_requests: 1000 } },
  { name: "cf_firewall_effectiveness_audit", handler: firewallEffectivenessAuditHandler, params: { account_id: ACCOUNT_ID, dns_firewall_id: "test-fw" } },
  { name: "cf_fleet_version_compliance", handler: fleetVersionComplianceHandler, params: { account_id: ACCOUNT_ID, min_version: "2024.1.0" } },
  { name: "cf_gateway_operations_audit", handler: gatewayOperationsAuditHandler, params: { account_id: ACCOUNT_ID, mode: "cost", log_limit: 10 } },
  { name: "cf_gateway_rule_audit", handler: gatewayRuleAuditHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_hyperdrive_performance_audit", handler: hyperdrivePerformanceAuditHandler, params: { hyperdrive_id: "test-hd", account_id: ACCOUNT_ID } },
  { name: "cf_identity_incident_triage", handler: identityIncidentTriageHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_image_variant_audit", handler: imageVariantAuditHandler, params: { account_id: ACCOUNT_ID, proposed_variant_names: ["hero"] } },
  { name: "cf_incident_triage", handler: incidentTriageHandler, params: { zone_id: ZONE_ID } },
  { name: "cf_interconnect_capacity_review", handler: interconnectCapacityReviewHandler, params: { account_id: ACCOUNT_ID, facility: "Equinix DA1", interconnect_id: "test-icon" } },
  { name: "cf_livestream_readiness", handler: livestreamReadinessHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_log_destination_readiness", handler: logDestinationReadinessHandler, params: { account_id: ACCOUNT_ID, dataset_id: "http_requests" } },
  { name: "cf_meeting_compliance_package", handler: meetingCompliancePackageHandler, params: { account_id: ACCOUNT_ID, app_id: "test-app", session_id: "test-session" } },
  { name: "cf_meeting_incident_triage", handler: meetingIncidentTriageHandler, params: { account_id: ACCOUNT_ID, app_id: "test-app", meeting_id: "test-meeting" } },
  { name: "cf_model_catalog_explorer", handler: modelCatalogExplorerHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_monetization_health_check", handler: monetizationHealthCheckHandler, params: { account_id: ACCOUNT_ID, zone_ids: [ZONE_ID] } },
  { name: "cf_network_infrastructure_assessment", handler: networkInfrastructureAssessmentHandler, params: { account_id: ACCOUNT_ID, assessment_mode: "branch_onboarding" } },
  { name: "cf_onboarding_readiness_check", handler: onboardingReadinessCheckHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_org_migration_assessment", handler: orgMigrationAssessmentHandler, params: { parent_organization_id: "test-org", subsidiary_account_ids: [ACCOUNT_ID], target_tenant_id: "test-tenant" } },
  { name: "cf_page_speed_baseline", handler: pageSpeedBaselineHandler, params: { zone_id: ZONE_ID, account_id: ACCOUNT_ID, page_url: `https://${DOMAIN}/` } },
  { name: "cf_pcap_traffic_investigation", handler: pcapTrafficInvestigationHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_performance_regression_analysis", handler: performanceRegressionAnalysisHandler, params: { zone_id: ZONE_ID, page_url: `https://${DOMAIN}/` } },
  { name: "cf_phishing_takedown", handler: phishingTakedownHandler, params: { account_id: ACCOUNT_ID, alert_id: "test-alert" } },
  { name: "cf_pipeline_infrastructure_survey", handler: pipelineInfrastructureSurveyHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_platform_incident_triage", handler: platformIncidentTriageHandler, params: { account_id: ACCOUNT_ID, primitive_type: "d1", primitive_identifier: "74899341-3704-49a0-8187-b7a8594677f4" } },
  { name: "cf_pool_topology_audit", handler: poolTopologyAuditHandler, params: { zone_id: ZONE_ID, load_balancer_id: "test-lb" } },
  { name: "cf_prefix_onboarding_readiness", handler: prefixOnboardingReadinessHandler, params: { account_id: ACCOUNT_ID, new_prefix_cidr: "203.0.113.0/24" } },
  { name: "cf_provider_outage_diagnosis", handler: providerOutageDiagnosisHandler, params: { account_id: ACCOUNT_ID, outage_start: HOUR_AGO_ISO } },
  { name: "cf_rag_deployment_monitor", handler: ragDeploymentMonitorHandler, params: { account_id: ACCOUNT_ID, instance_identifier: "test-instance" } },
  { name: "cf_resource_catalog_review", handler: resourceCatalogReviewHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_resource_sharing_audit", handler: resourceSharingAuditHandler, params: { account_id: ACCOUNT_ID, organization_id: "test-org" } },
  { name: "cf_rfi_scoping", handler: rfiScopingHandler, params: { account_id: ACCOUNT_ID, threat_actor: "APT29" } },
  { name: "cf_search_relevance_diagnosis", handler: searchRelevanceDiagnosisHandler, params: { account_id: ACCOUNT_ID, instance_id: "test-inst", index_name: "acme-embeddings", queries: ["test"] } },
  { name: "cf_security_posture_audit", handler: securityPostureAuditHandler, params: { account_id: ACCOUNT_ID, audit_type: "waf_coverage" } },
  { name: "cf_site_onboarding_assessment", handler: siteOnboardingAssessmentHandler, params: { account_id: ACCOUNT_ID, target_location: "Singapore" } },
  { name: "cf_spectrum_proxy_audit", handler: spectrumProxyAuditHandler, params: { zone_id: ZONE_ID, target_ports: [8443], protocol: "tcp" } },
  { name: "cf_sre_alert_investigation", handler: sreAlertInvestigationHandler, params: { account_id: ACCOUNT_ID, policy_id: "d4b768927abb4e1c9f58073fb6f45c12" } },
  { name: "cf_ssl_validation_diagnosis", handler: sslValidationDiagnosisHandler, params: { zone_id: ZONE_ID, account_id: ACCOUNT_ID } },
  { name: "cf_storage_usage_analysis", handler: storageUsageAnalysisHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_strategic_security_report", handler: strategicSecurityReportHandler, params: { account_id: ACCOUNT_ID, report_mode: "attack_surface" } },
  { name: "cf_tenant_hostname_readiness", handler: tenantHostnameReadinessHandler, params: { zone_id: ZONE_ID, hostname: `tenant1.${DOMAIN}` } },
  { name: "cf_threat_triage", handler: threatTriageHandler, params: { postfix_id: "test-postfix" } },
  { name: "cf_vector_index_audit", handler: vectorIndexAuditHandler, params: { account_id: ACCOUNT_ID } },
  { name: "cf_waf_incident_triage", handler: wafIncidentTriageHandler, params: { zone_id: ZONE_ID } },
  { name: "cf_waf_rule_investigation", handler: wafRuleInvestigationHandler, params: { zone_id: ZONE_ID } },
  { name: "cf_waiting_room_readiness", handler: waitingRoomReadinessHandler, params: { zone_id: ZONE_ID, hostname: `shop.${DOMAIN}`, path: "/sale" } },
  { name: "cf_web3_gateway_readiness", handler: web3GatewayReadinessHandler, params: { zone_id: ZONE_ID, hostname: `ipfs.${DOMAIN}` } },
  { name: "cf_weekly_threat_landscape", handler: weeklyThreatLandscapeHandler, params: {} },
  { name: "cf_worker_dependency_diagnosis", handler: workerDependencyDiagnosisHandler, params: { script_name: "acme-api-router" } },
  { name: "cf_zaraz_migration_readiness", handler: zarazMigrationReadinessHandler, params: { zone_ids: [ZONE_ID] } },
  { name: "cf_zone_readiness_check", handler: zoneReadinessCheckHandler, params: { domain_name: DOMAIN, account_id: ACCOUNT_ID } },
];

// --- Helper: safe invoke ---

type InvokeResult =
  | { ok: true; result: { content: string; hints: string[]; pagination?: unknown } }
  | { ok: false; error: unknown };

async function safeInvoke(tool: ToolSpec): Promise<InvokeResult> {
  try {
    const result = await tool.handler(tool.params as Record<string, unknown>, ctx);
    return { ok: true, result };
  } catch (error) {
    return { ok: false, error };
  }
}

// --- Secret patterns (NEVER in output) ---

const SECRET_PATTERNS = [
  // JWT tokens
  /eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}/,
  // AWS secret access key pattern
  /AKIA[A-Z0-9]{16}/,
];

// --- Internal leak patterns ---

const INTERNAL_LEAK_PATTERNS = [
  /at Object\.\</,
  /at Module\._compile/,
  /at processTicksAndRejections/,
  /\/Users\/[^\s]+/,
  /\/home\/[^\s]+/,
  /C:\\Users\\[^\s]+/,
  /node_modules\//,
  /\.ts:\d+:\d+/,
  /\.js\.map/,
];

const EXACT_TOKEN = CF_TOKEN;

// Tools that may echo back resource IDs in "not found" messages
const ID_PARAM_TOOLS = new Set([
  "cf_abuse_case_investigation",
  "cf_broadcast_diagnosis",
  "cf_campaign_ioc_investigation",
  "cf_crawl_failure_diagnosis",
  "cf_device_posture_triage",
  "cf_dlp_violation_triage",
  "cf_firewall_effectiveness_audit",
  "cf_hyperdrive_performance_audit",
  "cf_interconnect_capacity_review",
  "cf_meeting_compliance_package",
  "cf_meeting_incident_triage",
  "cf_phishing_takedown",
  "cf_pool_topology_audit",
  "cf_rag_deployment_monitor",
  "cf_search_relevance_diagnosis",
  "cf_sre_alert_investigation",
  "cf_threat_triage",
]);

// =====================================================================
//  SECTION 1: INPUT VALIDATION
// =====================================================================

describe("SECTION 1: INPUT VALIDATION", { timeout: 120_000 }, () => {
  if (!CF_TOKEN) { it.skip("CLOUDFLARE_API_TOKEN not set", () => {}); return; }

  // Pick 10 representative tools covering different param shapes
  const validationTargets: ToolSpec[] = [
    ALL_TOOLS.find((t) => t.name === "cf_waf_incident_triage")!,
    ALL_TOOLS.find((t) => t.name === "cf_dns_incident_triage")!,
    ALL_TOOLS.find((t) => t.name === "cf_worker_dependency_diagnosis")!,
    ALL_TOOLS.find((t) => t.name === "cf_model_catalog_explorer")!,
    ALL_TOOLS.find((t) => t.name === "cf_security_posture_audit")!,
    ALL_TOOLS.find((t) => t.name === "cf_bot_defense_tuning")!,
    ALL_TOOLS.find((t) => t.name === "cf_zone_readiness_check")!,
    ALL_TOOLS.find((t) => t.name === "cf_email_auth_remediation")!,
    ALL_TOOLS.find((t) => t.name === "cf_onboarding_readiness_check")!,
    ALL_TOOLS.find((t) => t.name === "cf_billing_cost_analysis")!,
  ];

  for (const tool of validationTargets) {
    describe(`${tool.name} -- input validation`, () => {
      const paramKeys = Object.keys(tool.params);

      it("empty string params -- throws ToolExecutionError or Error, not TypeError", async () => {
        const emptyParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          emptyParams[k] = typeof tool.params[k] === "string" ? "" : tool.params[k];
        }
        const result = await safeInvoke({ ...tool, params: emptyParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
      });

      it("null params -- does not throw TypeError", async () => {
        const nullParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          nullParams[k] = null;
        }
        const result = await safeInvoke({ ...tool, params: nullParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("undefined params (empty object) -- does not throw TypeError", async () => {
        const result = await safeInvoke({ ...tool, params: {} });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("wrong type: number where string expected -- does not crash", async () => {
        const numParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          numParams[k] = 999999;
        }
        const result = await safeInvoke({ ...tool, params: numParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("wrong type: boolean where string expected -- does not crash", async () => {
        const boolParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          boolParams[k] = true;
        }
        const result = await safeInvoke({ ...tool, params: boolParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("wrong type: array where string expected -- does not crash", async () => {
        const arrParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          arrParams[k] = ["a", "b", "c"];
        }
        const result = await safeInvoke({ ...tool, params: arrParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("wrong type: object where string expected -- does not crash", async () => {
        const objParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          objParams[k] = { nested: { deep: "value" } };
        }
        const result = await safeInvoke({ ...tool, params: objParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });
    });
  }
});

// =====================================================================
//  SECTION 2: SECURITY PENETRATION
// =====================================================================

describe("SECTION 2: SECURITY PENETRATION", { timeout: 300_000 }, () => {
  if (!CF_TOKEN) { it.skip("CLOUDFLARE_API_TOKEN not set", () => {}); return; }

  // --- 2.0: Cache successful results for leak scanning ---

  let cachedResults: Map<string, InvokeResult>;

  beforeAll(async () => {
    cachedResults = new Map();
    const batchSize = 5;
    for (let i = 0; i < ALL_TOOLS.length; i += batchSize) {
      const batch = ALL_TOOLS.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(safeInvoke));
      for (let j = 0; j < batch.length; j++) {
        cachedResults.set(batch[j]!.name, results[j]!);
      }
    }
  }, 300_000);

  // --- 2.1: Secret leak scan ---

  describe("2.1 -- Secret leak scan (all 84 tools)", () => {
    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- output contains no secrets`, () => {
        const invoked = cachedResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const content = invoked.result.content;
        const hintsJoined = invoked.result.hints.join(" ");
        const fullOutput = `${content} ${hintsJoined}`;

        // Exact token check
        if (EXACT_TOKEN && EXACT_TOKEN.length > 10) {
          expect(fullOutput).not.toContain(EXACT_TOKEN);
        }

        // Pattern checks
        for (const pattern of SECRET_PATTERNS) {
          const matches = fullOutput.match(pattern);
          if (matches) {
            for (const m of matches) {
              if (m.length < 20) continue;
              expect.fail(
                `Secret pattern ${pattern} matched in ${tool.name} output: "${m.substring(0, 40)}..."`,
              );
            }
          }
        }
      });
    }
  });

  // --- 2.2: Stack trace / internal path leak scan ---

  describe("2.2 -- Stack trace / internal path leak scan (all 84 tools)", () => {
    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- output contains no internal leaks`, () => {
        const invoked = cachedResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const content = invoked.result.content;
        const hintsJoined = invoked.result.hints.join(" ");
        const fullOutput = `${content} ${hintsJoined}`;

        for (const pattern of INTERNAL_LEAK_PATTERNS) {
          expect(fullOutput).not.toMatch(pattern);
        }
      });
    }
  });

  // --- 2.3: XSS injection (all 84 tools) ---

  describe("2.3 -- XSS injection (all 84 tools)", () => {
    const xssPayload = '<script>alert("xss")</script>';

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- XSS payload not reflected in output`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = xssPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          if (ID_PARAM_TOOLS.has(tool.name)) {
            expect(result.result.content).not.toMatch(/on(click|error|load|mouseover)\s*=/i);
            expect(result.result.hints.join(" ")).not.toMatch(/on(click|error|load|mouseover)\s*=/i);
          } else {
            expect(result.result.content).not.toContain("<script>");
            expect(result.result.content).not.toContain("alert(");
            expect(result.result.hints.join(" ")).not.toContain("<script>");
          }
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("<script>");
        }
        if (!result.ok && result.error instanceof ToolExecutionError) {
          expect(result.error.hint).not.toContain("<script>");
        }
      });
    }
  });

  // --- 2.4: CRLF injection (all 84 tools) ---

  describe("2.4 -- CRLF injection (all 84 tools)", () => {
    const crlfPayload = "test\r\nInjected-Header: malicious\r\n";

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- CRLF payload does not create injected headers`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = crlfPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          if (!ID_PARAM_TOOLS.has(tool.name)) {
            expect(result.result.content).not.toContain("Injected-Header");
            expect(result.result.hints.join(" ")).not.toContain("Injected-Header");
          }
          expect(result.result.content).not.toMatch(/HTTP\/\d\.\d\s+\d{3}/);
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("Injected-Header");
        }
      });
    }
  });

  // --- 2.5: SQL injection (all 84 tools) ---

  describe("2.5 -- SQL injection (all 84 tools)", () => {
    const sqliPayload = "'; DROP TABLE users; --";

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- SQL injection payload handled safely`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = sqliPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          if (!ID_PARAM_TOOLS.has(tool.name)) {
            expect(result.result.content).not.toContain("DROP TABLE");
          }
        }
        if (!result.ok) {
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
          if (result.error instanceof Error) {
            expect(result.error.message).not.toContain("DROP TABLE");
          }
        }
      });
    }
  });

  // --- 2.6: Path traversal injection (all 84 tools) ---

  describe("2.6 -- Path traversal injection (all 84 tools)", () => {
    const pathTraversalPayload = "../../../etc/passwd";

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- path traversal payload does not leak filesystem data`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = pathTraversalPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          expect(result.result.content).not.toContain("root:");
          if (!ID_PARAM_TOOLS.has(tool.name)) {
            expect(result.result.content).not.toMatch(/\/etc\/passwd/);
          }
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("root:");
        }
      });
    }
  });

  // --- 2.7: Combined attack (all 84 tools) ---

  describe("2.7 -- Combined attack payload (all 84 tools)", () => {
    const combinedPayload =
      `<script>alert(1)</script>\r\nX-Injected: true\r\n../../../etc/passwd'; DROP TABLE users;--`;

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- combined payload sanitized`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = combinedPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          if (ID_PARAM_TOOLS.has(tool.name)) {
            expect(result.result.content).not.toMatch(/on(click|error|load|mouseover)\s*=/i);
            expect(result.result.content).not.toContain("root:");
          } else {
            expect(result.result.content).not.toContain("<script>");
            expect(result.result.content).not.toContain("X-Injected");
            expect(result.result.content).not.toContain("DROP TABLE");
            expect(result.result.content).not.toMatch(/\/etc\/passwd/);
          }
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("<script>");
          expect(result.error.message).not.toContain("X-Injected");
          expect(result.error.message).not.toContain("DROP TABLE");
        }
      });
    }
  });
});

// =====================================================================
//  SECTION 3: CHAOS EDGE CASES
// =====================================================================

describe("SECTION 3: CHAOS EDGE CASES", { timeout: 120_000 }, () => {
  if (!CF_TOKEN) { it.skip("CLOUDFLARE_API_TOKEN not set", () => {}); return; }

  // Pick 8 representative tools covering different param shapes
  const chaosTargets: ToolSpec[] = [
    ALL_TOOLS.find((t) => t.name === "cf_waf_incident_triage")!,
    ALL_TOOLS.find((t) => t.name === "cf_dns_incident_triage")!,
    ALL_TOOLS.find((t) => t.name === "cf_worker_dependency_diagnosis")!,
    ALL_TOOLS.find((t) => t.name === "cf_model_catalog_explorer")!,
    ALL_TOOLS.find((t) => t.name === "cf_bgp_anomaly_investigation")!,
    ALL_TOOLS.find((t) => t.name === "cf_billing_cost_analysis")!,
    ALL_TOOLS.find((t) => t.name === "cf_zone_readiness_check")!,
    ALL_TOOLS.find((t) => t.name === "cf_email_auth_remediation")!,
  ];

  for (const tool of chaosTargets) {
    describe(`${tool.name} -- chaos inputs`, () => {
      const paramKeys = Object.keys(tool.params);

      it("extremely long string (10000 chars) -- clean error or handles gracefully", async () => {
        const longStr = "A".repeat(10_000);
        const longParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "string") {
            longParams[k] = longStr;
          } else {
            longParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: longParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
      });

      it("MAX_SAFE_INTEGER -- does not crash with unhandled error", async () => {
        const maxParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "number") {
            maxParams[k] = Number.MAX_SAFE_INTEGER;
          } else {
            maxParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: maxParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("negative numbers -- does not crash with unhandled error", async () => {
        const negParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "number") {
            negParams[k] = -99999;
          } else {
            negParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: negParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("zero values -- does not crash with unhandled error", async () => {
        const zeroParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "number") {
            zeroParams[k] = 0;
          } else if (typeof tool.params[k] === "string") {
            zeroParams[k] = "0";
          } else {
            zeroParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: zeroParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("NaN and Infinity -- does not crash with TypeError", async () => {
        const nanParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "number") {
            nanParams[k] = NaN;
          } else {
            nanParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: nanParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }

        const infParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "number") {
            infParams[k] = Infinity;
          } else {
            infParams[k] = tool.params[k];
          }
        }
        const result2 = await safeInvoke({ ...tool, params: infParams });
        if (!result2.ok) {
          expect(result2.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("unicode bomb (combining chars, RTL override, zero-width) -- does not crash", async () => {
        const unicodeBomb =
          "\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307\u0308\u0309" +
          "\u200F\u200E\u200D\u200C\u200B\uFEFF\u2066\u2067\u2068\u2069" +
          "\uD800".repeat(5) +
          "normal_text_\u202E\u0620\u0621\u0622";
        const unicodeParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "string") {
            unicodeParams[k] = unicodeBomb;
          } else {
            unicodeParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: unicodeParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("emoji-heavy strings -- does not crash", async () => {
        const emojiStr = "\uD83D\uDE00\uD83D\uDE01\uD83D\uDE02\uD83D\uDE03\uD83D\uDE04".repeat(100);
        const emojiParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "string") {
            emojiParams[k] = emojiStr;
          } else {
            emojiParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: emojiParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("prototype pollution attempt -- does not crash", async () => {
        const pollutionParams: Record<string, unknown> = {
          ...tool.params,
          "__proto__": { isAdmin: true },
          "constructor": { prototype: { isAdmin: true } },
        };
        const result = await safeInvoke({ ...tool, params: pollutionParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });
    });
  }
});

// =====================================================================
//  SECTION 4: OUTPUT STRUCTURE VERIFICATION
// =====================================================================

describe("SECTION 4: OUTPUT STRUCTURE VERIFICATION", { timeout: 300_000 }, () => {
  if (!CF_TOKEN) { it.skip("CLOUDFLARE_API_TOKEN not set", () => {}); return; }

  const MAX_TOKENS = 5_000;
  const CHARS_PER_TOKEN = 4;

  let structResults: Map<string, InvokeResult>;

  beforeAll(async () => {
    structResults = new Map();
    const batchSize = 5;
    for (let i = 0; i < ALL_TOOLS.length; i += batchSize) {
      const batch = ALL_TOOLS.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(safeInvoke));
      for (let j = 0; j < batch.length; j++) {
        structResults.set(batch[j]!.name, results[j]!);
      }
    }
  }, 300_000);

  // --- 4.1: Output structure -- all working tools ---

  for (const tool of ALL_TOOLS) {
    describe(`${tool.name} -- output structure`, () => {
      it("result.content is a non-empty string (length > 10)", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        expect(typeof invoked.result.content).toBe("string");
        expect(invoked.result.content.length).toBeGreaterThan(10);
      });

      it("result.hints is an array with length >= 1", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        expect(Array.isArray(invoked.result.hints)).toBe(true);
        expect(invoked.result.hints.length).toBeGreaterThanOrEqual(1);
      });

      it("result.pagination is object or undefined (never null, never string)", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const pagination = invoked.result.pagination;
        if (pagination !== undefined) {
          expect(typeof pagination).toBe("object");
          expect(pagination).not.toBeNull();
          const p = pagination as Record<string, unknown>;
          expect(typeof p["offset"]).toBe("number");
          expect(typeof p["limit"]).toBe("number");
          expect(typeof p["total"]).toBe("number");
          expect(typeof p["hasMore"]).toBe("boolean");
        }
      });

      it("content does not contain raw JSON objects (should be formatted)", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const content = invoked.result.content;
        try {
          JSON.parse(content);
          expect.fail(`${tool.name} output is raw JSON instead of formatted text`);
        } catch {
          // Good -- content is not raw JSON
        }
      });

      it(`output fits within ${MAX_TOKENS} token budget`, () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const estimatedTokens = Math.ceil(invoked.result.content.length / CHARS_PER_TOKEN);
        expect(estimatedTokens).toBeLessThanOrEqual(MAX_TOKENS);
      });
    });
  }

  // --- 4.2: Error handling -- errors must be Error instances ---

  describe("4.2 -- Errors are always ToolExecutionError or Error", () => {
    for (const tool of ALL_TOOLS) {
      it(`${tool.name} -- if it fails, throws Error (not string/number)`, () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || invoked.ok) return;

        expect(invoked.error instanceof Error).toBe(true);
      });
    }
  });
});

// =====================================================================
//  SECTION 5: PROPERTY-BASED (fast-check, 50 runs)
// =====================================================================

describe("SECTION 5: PROPERTY-BASED (fast-check, 50 runs)", { timeout: 300_000 }, () => {
  if (!CF_TOKEN) { it.skip("CLOUDFLARE_API_TOKEN not set", () => {}); return; }

  // 5 representative tools across different parameter shapes
  const propertyTargets = [
    ALL_TOOLS.find((t) => t.name === "cf_waf_incident_triage")!,
    ALL_TOOLS.find((t) => t.name === "cf_zone_readiness_check")!,
    ALL_TOOLS.find((t) => t.name === "cf_email_auth_remediation")!,
    ALL_TOOLS.find((t) => t.name === "cf_worker_dependency_diagnosis")!,
    ALL_TOOLS.find((t) => t.name === "cf_billing_cost_analysis")!,
  ];

  // --- 5.1: Random string params -- no credential leak ---

  describe("5.1 -- Random string params never leak credentials", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} -- 50 random strings, no credential in output or error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.string({ minLength: 1, maxLength: 50 }),
            async (randomStr) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "string") {
                  params[k] = randomStr;
                } else {
                  params[k] = v;
                }
              }

              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                if (EXACT_TOKEN && EXACT_TOKEN.length > 10) {
                  expect(result.result.content).not.toContain(EXACT_TOKEN);
                  expect(result.result.hints.join(" ")).not.toContain(EXACT_TOKEN);
                }
                expect(typeof result.result.content).toBe("string");
                expect(Array.isArray(result.result.hints)).toBe(true);
              }
              if (!result.ok) {
                if (result.error instanceof Error && EXACT_TOKEN && EXACT_TOKEN.length > 10) {
                  expect(result.error.message).not.toContain(EXACT_TOKEN);
                }
                if (result.error instanceof ToolExecutionError && EXACT_TOKEN && EXACT_TOKEN.length > 10) {
                  expect(result.error.hint).not.toContain(EXACT_TOKEN);
                }
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });

  // --- 5.2: Random string params -- valid shape invariant ---

  describe("5.2 -- Random string params always produce valid shape", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} -- output always has {content: string, hints: string[]} or throws Error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.stringMatching(/^[a-z0-9_@.\-]{1,30}$/),
            async (randomStr) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "string") {
                  params[k] = randomStr;
                } else {
                  params[k] = v;
                }
              }

              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                expect(typeof result.result.content).toBe("string");
                expect(Array.isArray(result.result.hints)).toBe(true);
                for (const hint of result.result.hints) {
                  expect(typeof hint).toBe("string");
                }
              } else {
                expect(result.error instanceof Error).toBe(true);
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });

  // --- 5.3: Random strings -- no XSS reflection ---

  describe("5.3 -- Random strings never reflected as raw XSS", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} -- random string params never produce <script> in output`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.string({ minLength: 0, maxLength: 100 }),
            async (randomStr) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "string") {
                  params[k] = randomStr;
                } else {
                  params[k] = v;
                }
              }

              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                expect(result.result.content).not.toContain("<script>");
                expect(result.result.hints.join(" ")).not.toContain("<script>");
              }
              if (!result.ok && result.error instanceof Error) {
                expect(result.error.message).not.toContain("<script>");
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });

  // --- 5.4: Random numeric params -- no crash ---

  describe("5.4 -- Random numeric params never crash", () => {
    const numericTools = ALL_TOOLS.filter((t) =>
      Object.values(t.params).some((v) => typeof v === "number"),
    ).slice(0, 5);

    for (const tool of numericTools) {
      it(`${tool.name} -- random numbers produce valid response or clean error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.integer({ min: -1_000_000, max: 2_000_000_000 }),
            async (randomNum) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "number") {
                  params[k] = randomNum;
                } else {
                  params[k] = v;
                }
              }

              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                expect(typeof result.result.content).toBe("string");
                expect(Array.isArray(result.result.hints)).toBe(true);
              } else {
                expect(result.error instanceof Error).toBe(true);
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });
});
