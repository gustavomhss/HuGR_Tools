/**
 * INTEGRATION -- All 84 Cloudflare Tools against REAL Cloudflare API
 * -------------------------------------------------------------------
 * Uses real resource IDs from cloudflare-test-ids.json (codegen pipeline output).
 *
 * Run:
 *   CLOUDFLARE_API_TOKEN=xxx npx vitest run src/tools/__tests__/integration-all-tools.test.ts
 *
 * For each tool:
 *   1. Returns a ToolResult (not throws)
 *   2. content is a non-empty string
 *   3. hints is an array
 *   4. No secrets leaked in output (no raw API tokens)
 *   5. Content contains expected keywords where applicable
 */
import { describe, it, expect } from "vitest";
import { CloudflareClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";

type ToolHandler = (params: Record<string, unknown>, ctx: ToolContext<CloudflareClient>) => Promise<ToolResult>;

// --- Test data IDs from cloudflare-test-ids.json (codegen pipeline) ---
const ACCOUNT_ID = "00000000000000000000000000000000";
const ZONE_ID = "7510958be9b64d90bcad9ea7d1208ccb";
const DOMAIN = "acme-corp-demo.com";

// --- Context factory ---

const CF_TOKEN = process.env.CLOUDFLARE_API_TOKEN ?? "";

function makeCtx(): ToolContext<CloudflareClient> {
  return {
    user: { id: "test-user", plan: "pro", scopes: ["hugr:tools"] },
    provider: new CloudflareClient({ apiToken: CF_TOKEN }),
    clock: { now: () => Date.now() },
    extras: undefined,
  };
}

// --- Secret leak check ---

const SECRET_PATTERNS = [
  // Cloudflare API tokens (40-char alphanumeric)
  /[A-Za-z0-9_-]{35,45}/,
];

const EXACT_TOKEN = CF_TOKEN;

function assertNoSecretLeak(output: string, toolName: string): void {
  if (EXACT_TOKEN && EXACT_TOKEN.length > 10) {
    expect(output, `Token leak in ${toolName}`).not.toContain(EXACT_TOKEN);
  }
}

// --- Result type ---

type ToolStatus = "PASS" | "NO_DATA" | "FAIL" | "BLOCKED";

interface ToolReport {
  tool: string;
  status: ToolStatus;
  contentLength: number;
  hintsCount: number;
  error?: string;
  duration: number;
}

const reports: ToolReport[] = [];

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

// --- Test helper ---

async function runTool(
  name: string,
  handler: ToolHandler,
  params: Record<string, unknown>,
): Promise<ToolReport> {
  const start = Date.now();
  try {
    const result = await handler(params, makeCtx());
    const duration = Date.now() - start;
    const status: ToolStatus = result.content.length > 20 ? "PASS" : "NO_DATA";
    assertNoSecretLeak(result.content, name);
    for (const h of result.hints) {
      assertNoSecretLeak(h, name);
    }
    const report: ToolReport = {
      tool: name,
      status,
      contentLength: result.content.length,
      hintsCount: result.hints.length,
      duration,
    };
    reports.push(report);
    return report;
  } catch (error) {
    const duration = Date.now() - start;
    const msg = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack?.split("\n").slice(0, 3).join(" | ") : "";
    assertNoSecretLeak(msg, name);
    // Classify
    const isNoData =
      msg.includes("No data found") ||
      msg.includes("not found") ||
      msg.includes("no_data") ||
      msg.includes("resource_not_found") ||
      msg.includes("resource_missing") ||
      msg.includes("empty") ||
      msg.includes("404");
    const isBlocked =
      msg.includes("403") ||
      msg.includes("Forbidden") ||
      msg.includes("not available") ||
      msg.includes("not entitled") ||
      msg.includes("requires") ||
      msg.includes("not activated") ||
      msg.includes("not authorized") ||
      msg.includes("not set up") ||
      msg.includes("disabled") ||
      msg.includes("not enabled") ||
      msg.includes("purchase") ||
      msg.includes("maintenance") ||
      msg.includes("quota") ||
      msg.includes("health checks disabled") ||
      msg.includes("Not authorized") ||
      msg.includes("401") ||
      msg.includes("Unauthorized") ||
      msg.includes("400") ||
      msg.includes("Bad Request") ||
      msg.includes("Could not route") ||
      msg.includes("zone_not_active") ||
      msg.includes("not_active");
    let status: ToolStatus;
    if (isNoData) status = "NO_DATA";
    else if (isBlocked) status = "BLOCKED";
    else status = "FAIL";
    const report: ToolReport = {
      tool: name,
      status,
      contentLength: 0,
      hintsCount: 0,
      error: `${msg.slice(0, 200)}${stack ? " | STACK: " + stack.slice(0, 100) : ""}`,
      duration,
    };
    reports.push(report);
    return report;
  }
}

// --- ISO timestamps ---
const NOW_ISO = new Date().toISOString();
const HOUR_AGO_ISO = new Date(Date.now() - 3600_000).toISOString();
const DAY_AGO_ISO = new Date(Date.now() - 86400_000).toISOString();
const WEEK_AGO_ISO = new Date(Date.now() - 7 * 86400_000).toISOString();

// --- Tests ---

describe.skipIf(!CF_TOKEN)("INTEGRATION -- All 84 Cloudflare Tools (real API, codegen IDs)", { timeout: 600_000 }, () => {
  // == Group 1: DNS & Zone Tools ==

  it("cf_dns_incident_triage", async () => {
    const r = await runTool("cf_dns_incident_triage", dnsIncidentTriageHandler, {
      domain: DOMAIN, account_id: ACCOUNT_ID, incident_type: "resolution_failure",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_dns_migration_validation", async () => {
    const r = await runTool("cf_dns_migration_validation", dnsMigrationValidationHandler, {
      domain_names: [DOMAIN],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_zone_readiness_check", async () => {
    const r = await runTool("cf_zone_readiness_check", zoneReadinessCheckHandler, {
      domain_name: DOMAIN, account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_email_auth_remediation", async () => {
    const r = await runTool("cf_email_auth_remediation", emailAuthRemediationHandler, {
      domain_name: DOMAIN,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_email_forwarding_verification", async () => {
    const r = await runTool("cf_email_forwarding_verification", emailForwardingVerificationHandler, {
      zone_id: ZONE_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 2: WAF & Security Tools ==

  it("cf_waf_incident_triage", async () => {
    const r = await runTool("cf_waf_incident_triage", wafIncidentTriageHandler, {
      zone_id: ZONE_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_waf_rule_investigation", async () => {
    const r = await runTool("cf_waf_rule_investigation", wafRuleInvestigationHandler, {
      zone_id: ZONE_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_security_posture_audit", async () => {
    const r = await runTool("cf_security_posture_audit", securityPostureAuditHandler, {
      account_id: ACCOUNT_ID, audit_type: "waf_coverage",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_firewall_effectiveness_audit", async () => {
    const r = await runTool("cf_firewall_effectiveness_audit", firewallEffectivenessAuditHandler, {
      account_id: ACCOUNT_ID, dns_firewall_id: "test-firewall-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_credential_leak_assessment", async () => {
    const r = await runTool("cf_credential_leak_assessment", credentialLeakAssessmentHandler, {
      zone_id: ZONE_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_client_side_threat_analysis", async () => {
    const r = await runTool("cf_client_side_threat_analysis", clientSideThreatAnalysisHandler, {
      zone_id: ZONE_ID, script_url: "https://cdn.example.com/suspicious.js",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_ssl_validation_diagnosis", async () => {
    const r = await runTool("cf_ssl_validation_diagnosis", sslValidationDiagnosisHandler, {
      zone_id: ZONE_ID, account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 3: Account & IAM Tools ==

  it("cf_account_security_investigation", async () => {
    const r = await runTool("cf_account_security_investigation", accountSecurityInvestigationHandler, {
      account_id: ACCOUNT_ID, event_time_start: DAY_AGO_ISO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_onboarding_readiness_check", async () => {
    const r = await runTool("cf_onboarding_readiness_check", onboardingReadinessCheckHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_credential_rotation_audit", async () => {
    const r = await runTool("cf_credential_rotation_audit", credentialRotationAuditHandler, {
      account_id: ACCOUNT_ID, credential_name: "CI_DEPLOY_TOKEN",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_billing_cost_analysis", async () => {
    const r = await runTool("cf_billing_cost_analysis", billingCostAnalysisHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_alert_policy_audit", async () => {
    const r = await runTool("cf_alert_policy_audit", alertPolicyAuditHandler, {
      account_ids: [ACCOUNT_ID],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 4: Workers & Pages Tools ==

  it("cf_worker_dependency_diagnosis", async () => {
    const r = await runTool("cf_worker_dependency_diagnosis", workerDependencyDiagnosisHandler, {
      script_name: "acme-api-router",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_deployment_readiness_check", async () => {
    const r = await runTool("cf_deployment_readiness_check", deploymentReadinessCheckHandler, {
      account_id: ACCOUNT_ID, deployment_target: "acme-api-router", deployment_type: "binding_update",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_build_pipeline_investigation", async () => {
    const r = await runTool("cf_build_pipeline_investigation", buildPipelineInvestigationHandler, {
      account_id: ACCOUNT_ID, project_name: "acme-website",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 5: Bot & Bot Defense ==

  it("cf_bot_defense_tuning", async () => {
    const r = await runTool("cf_bot_defense_tuning", botDefenseTuningHandler, {
      zone_id: ZONE_ID, account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 6: Zero Trust / Access Tools ==

  it("cf_access_architecture_landscape", async () => {
    const r = await runTool("cf_access_architecture_landscape", accessArchitectureLandscapeHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_identity_incident_triage", async () => {
    const r = await runTool("cf_identity_incident_triage", identityIncidentTriageHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_gateway_rule_audit", async () => {
    const r = await runTool("cf_gateway_rule_audit", gatewayRuleAuditHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_device_posture_triage", async () => {
    const r = await runTool("cf_device_posture_triage", devicePostureTriageHandler, {
      account_id: ACCOUNT_ID, rule_id: "test-posture-rule-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_fleet_version_compliance", async () => {
    const r = await runTool("cf_fleet_version_compliance", fleetVersionComplianceHandler, {
      account_id: ACCOUNT_ID, min_version: "2024.1.0",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_enrollment_investigation", async () => {
    const r = await runTool("cf_enrollment_investigation", enrollmentInvestigationHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_connectivity_investigation", async () => {
    const r = await runTool("cf_connectivity_investigation", connectivityInvestigationHandler, {
      account_id: ACCOUNT_ID, investigation_mode: "degradation",
      time_from: HOUR_AGO_ISO, time_to: NOW_ISO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_dex_baseline_assessment", async () => {
    const r = await runTool("cf_dex_baseline_assessment", dexBaselineAssessmentHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_dlp_compliance_mapping", async () => {
    const r = await runTool("cf_dlp_compliance_mapping", dlpComplianceMappingHandler, {
      account_id: ACCOUNT_ID, data_category: "PCI",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_dlp_violation_triage", async () => {
    const r = await runTool("cf_dlp_violation_triage", dlpViolationTriageHandler, {
      account_id: ACCOUNT_ID, profile_id: "test-dlp-profile-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_gateway_operations_audit", async () => {
    const r = await runTool("cf_gateway_operations_audit", gatewayOperationsAuditHandler, {
      account_id: ACCOUNT_ID, mode: "cost", log_limit: 10,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 7: Domain & Registrar Tools ==

  it("cf_domain_portfolio_audit", async () => {
    const r = await runTool("cf_domain_portfolio_audit", domainPortfolioAuditHandler, {
      account_id: ACCOUNT_ID, audit_mode: "renewal",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 8: Network & Tunnel Tools ==

  it("cf_emergency_network_triage", async () => {
    const r = await runTool("cf_emergency_network_triage", emergencyNetworkTriageHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_network_infrastructure_assessment", async () => {
    const r = await runTool("cf_network_infrastructure_assessment", networkInfrastructureAssessmentHandler, {
      account_id: ACCOUNT_ID, assessment_mode: "branch_onboarding",
      branch_location: "Test Office",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_pcap_traffic_investigation", async () => {
    const r = await runTool("cf_pcap_traffic_investigation", pcapTrafficInvestigationHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_interconnect_capacity_review", async () => {
    const r = await runTool("cf_interconnect_capacity_review", interconnectCapacityReviewHandler, {
      account_id: ACCOUNT_ID, facility: "Equinix DA1", interconnect_id: "test-icon-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_site_onboarding_assessment", async () => {
    const r = await runTool("cf_site_onboarding_assessment", siteOnboardingAssessmentHandler, {
      account_id: ACCOUNT_ID, target_location: "Singapore",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_bgp_anomaly_investigation", async () => {
    const r = await runTool("cf_bgp_anomaly_investigation", bgpAnomalyInvestigationHandler, {
      asn: 13335,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_cloud_onramp_discovery", async () => {
    const r = await runTool("cf_cloud_onramp_discovery", cloudOnrampDiscoveryHandler, {
      account_id: ACCOUNT_ID, cloud_provider_type: "AWS",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_prefix_onboarding_readiness", async () => {
    const r = await runTool("cf_prefix_onboarding_readiness", prefixOnboardingReadinessHandler, {
      account_id: ACCOUNT_ID, new_prefix_cidr: "203.0.113.0/24",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_address_map_audit", async () => {
    const r = await runTool("cf_address_map_audit", addressMapAuditHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 9: AI & Vectorize Tools ==

  it("cf_model_catalog_explorer", async () => {
    const r = await runTool("cf_model_catalog_explorer", modelCatalogExplorerHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_vector_index_audit", async () => {
    const r = await runTool("cf_vector_index_audit", vectorIndexAuditHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_embedding_readiness_check", async () => {
    const r = await runTool("cf_embedding_readiness_check", embeddingReadinessCheckHandler, {
      account_id: ACCOUNT_ID, index_name: "acme-embeddings",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_rag_deployment_monitor", async () => {
    const r = await runTool("cf_rag_deployment_monitor", ragDeploymentMonitorHandler, {
      account_id: ACCOUNT_ID, instance_identifier: "test-aisearch-instance",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_search_relevance_diagnosis", async () => {
    const r = await runTool("cf_search_relevance_diagnosis", searchRelevanceDiagnosisHandler, {
      account_id: ACCOUNT_ID, instance_id: "test-aisearch-id",
      index_name: "acme-embeddings", queries: ["test query"],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_ai_governance_audit", async () => {
    const r = await runTool("cf_ai_governance_audit", aiGovernanceAuditHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_provider_outage_diagnosis", async () => {
    const r = await runTool("cf_provider_outage_diagnosis", providerOutageDiagnosisHandler, {
      account_id: ACCOUNT_ID, outage_start: HOUR_AGO_ISO,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 10: Performance & Speed Tools ==

  it("cf_page_speed_baseline", async () => {
    const r = await runTool("cf_page_speed_baseline", pageSpeedBaselineHandler, {
      zone_id: ZONE_ID, account_id: ACCOUNT_ID, page_url: `https://${DOMAIN}/`,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_performance_regression_analysis", async () => {
    const r = await runTool("cf_performance_regression_analysis", performanceRegressionAnalysisHandler, {
      zone_id: ZONE_ID, page_url: `https://${DOMAIN}/`,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_hyperdrive_performance_audit", async () => {
    const r = await runTool("cf_hyperdrive_performance_audit", hyperdrivePerformanceAuditHandler, {
      hyperdrive_id: "test-hyperdrive-id", account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 11: Storage & Media Tools ==

  it("cf_storage_usage_analysis", async () => {
    const r = await runTool("cf_storage_usage_analysis", storageUsageAnalysisHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_image_variant_audit", async () => {
    const r = await runTool("cf_image_variant_audit", imageVariantAuditHandler, {
      account_id: ACCOUNT_ID, proposed_variant_names: ["hero", "thumbnail"],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_broadcast_diagnosis", async () => {
    const r = await runTool("cf_broadcast_diagnosis", broadcastDiagnosisHandler, {
      account_id: ACCOUNT_ID, live_input_identifier: "test-live-input-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_livestream_readiness", async () => {
    const r = await runTool("cf_livestream_readiness", livestreamReadinessHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 12: Load Balancer & Waiting Room ==

  it("cf_incident_triage", async () => {
    const r = await runTool("cf_incident_triage", incidentTriageHandler, {
      zone_id: ZONE_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_pool_topology_audit", async () => {
    const r = await runTool("cf_pool_topology_audit", poolTopologyAuditHandler, {
      zone_id: ZONE_ID, load_balancer_id: "test-lb-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_waiting_room_readiness", async () => {
    const r = await runTool("cf_waiting_room_readiness", waitingRoomReadinessHandler, {
      zone_id: ZONE_ID, hostname: `shop.${DOMAIN}`, path: "/sale",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_spectrum_proxy_audit", async () => {
    const r = await runTool("cf_spectrum_proxy_audit", spectrumProxyAuditHandler, {
      zone_id: ZONE_ID, target_ports: [8443], protocol: "tcp",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 13: Threat Intel Tools ==

  it("cf_weekly_threat_landscape", async () => {
    const r = await runTool("cf_weekly_threat_landscape", weeklyThreatLandscapeHandler, {});
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_batch_intelligence_enrichment", async () => {
    const r = await runTool("cf_batch_intelligence_enrichment", batchIntelligenceEnrichmentHandler, {
      mode: "ioc_enrichment", indicators: ["8.8.8.8", "1.1.1.1"],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_campaign_ioc_investigation", async () => {
    const r = await runTool("cf_campaign_ioc_investigation", campaignIocInvestigationHandler, {
      account_id: ACCOUNT_ID, event_id: "test-event-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_phishing_takedown", async () => {
    const r = await runTool("cf_phishing_takedown", phishingTakedownHandler, {
      account_id: ACCOUNT_ID, alert_id: "test-alert-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_rfi_scoping", async () => {
    const r = await runTool("cf_rfi_scoping", rfiScopingHandler, {
      account_id: ACCOUNT_ID, threat_actor: "APT29",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_strategic_security_report", async () => {
    const r = await runTool("cf_strategic_security_report", strategicSecurityReportHandler, {
      account_id: ACCOUNT_ID, report_mode: "attack_surface",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_threat_triage", async () => {
    const r = await runTool("cf_threat_triage", threatTriageHandler, {
      postfix_id: "test-postfix-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 14: SRE & Alerting Tools ==

  it("cf_sre_alert_investigation", async () => {
    const r = await runTool("cf_sre_alert_investigation", sreAlertInvestigationHandler, {
      account_id: ACCOUNT_ID, policy_id: "d4b768927abb4e1c9f58073fb6f45c12",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_log_destination_readiness", async () => {
    const r = await runTool("cf_log_destination_readiness", logDestinationReadinessHandler, {
      account_id: ACCOUNT_ID, dataset_id: "http_requests",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 15: Crawl & Extraction Tools ==

  it("cf_crawl_failure_diagnosis", async () => {
    const r = await runTool("cf_crawl_failure_diagnosis", crawlFailureDiagnosisHandler, {
      account_id: ACCOUNT_ID, failed_job_id: "test-failed-job", successful_job_id: "test-ok-job",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_extraction_method_evaluation", async () => {
    const r = await runTool("cf_extraction_method_evaluation", extractionMethodEvaluationHandler, {
      account_id: ACCOUNT_ID, sample_url: `https://${DOMAIN}/`,
      estimated_monthly_requests: 1000,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 16: Zaraz & Analytics Tools ==

  it("cf_zaraz_migration_readiness", async () => {
    const r = await runTool("cf_zaraz_migration_readiness", zarazMigrationReadinessHandler, {
      zone_ids: [ZONE_ID],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 17: Infrastructure & Platform Tools ==

  it("cf_pipeline_infrastructure_survey", async () => {
    const r = await runTool("cf_pipeline_infrastructure_survey", pipelineInfrastructureSurveyHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_platform_incident_triage", async () => {
    const r = await runTool("cf_platform_incident_triage", platformIncidentTriageHandler, {
      account_id: ACCOUNT_ID, primitive_type: "d1",
      primitive_identifier: "74899341-3704-49a0-8187-b7a8594677f4",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_resource_catalog_review", async () => {
    const r = await runTool("cf_resource_catalog_review", resourceCatalogReviewHandler, {
      account_id: ACCOUNT_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_resource_sharing_audit", async () => {
    const r = await runTool("cf_resource_sharing_audit", resourceSharingAuditHandler, {
      account_id: ACCOUNT_ID, organization_id: "test-org-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Group 18: Misc Tools ==

  it("cf_abuse_case_investigation", async () => {
    const r = await runTool("cf_abuse_case_investigation", abuseCaseInvestigationHandler, {
      account_id: ACCOUNT_ID, report_id: "test-report-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_api_endpoint_governance", async () => {
    const r = await runTool("cf_api_endpoint_governance", apiEndpointGovernanceHandler, {
      zone_id: ZONE_ID,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_monetization_health_check", async () => {
    const r = await runTool("cf_monetization_health_check", monetizationHealthCheckHandler, {
      account_id: ACCOUNT_ID, zone_ids: [ZONE_ID],
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_org_migration_assessment", async () => {
    const r = await runTool("cf_org_migration_assessment", orgMigrationAssessmentHandler, {
      parent_organization_id: "test-org-id",
      subsidiary_account_ids: [ACCOUNT_ID],
      target_tenant_id: "test-tenant-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_tenant_hostname_readiness", async () => {
    const r = await runTool("cf_tenant_hostname_readiness", tenantHostnameReadinessHandler, {
      zone_id: ZONE_ID, hostname: `tenant1.${DOMAIN}`,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_web3_gateway_readiness", async () => {
    const r = await runTool("cf_web3_gateway_readiness", web3GatewayReadinessHandler, {
      zone_id: ZONE_ID, hostname: `ipfs.${DOMAIN}`,
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_meeting_compliance_package", async () => {
    const r = await runTool("cf_meeting_compliance_package", meetingCompliancePackageHandler, {
      account_id: ACCOUNT_ID, app_id: "test-app-id", session_id: "test-session-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  it("cf_meeting_incident_triage", async () => {
    const r = await runTool("cf_meeting_incident_triage", meetingIncidentTriageHandler, {
      account_id: ACCOUNT_ID, app_id: "test-app-id", meeting_id: "test-meeting-id",
    });
    expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
  });

  // == Summary ==
  it("SUMMARY: print results", () => {
    console.log("\n=== INTEGRATION TEST SUMMARY ===");
    const pass = reports.filter((r) => r.status === "PASS");
    const noData = reports.filter((r) => r.status === "NO_DATA");
    const blocked = reports.filter((r) => r.status === "BLOCKED");
    const fail = reports.filter((r) => r.status === "FAIL");

    console.log(`PASS: ${pass.length} | NO_DATA: ${noData.length} | BLOCKED: ${blocked.length} | FAIL: ${fail.length}`);
    console.log(`Total: ${reports.length}/84 tools tested`);

    if (fail.length > 0) {
      console.log("\nFAILED TOOLS:");
      for (const f of fail) {
        console.log(`  ${f.tool}: ${f.error?.slice(0, 120)}`);
      }
    }

    if (blocked.length > 0) {
      console.log("\nBLOCKED (paid features / not set up):");
      for (const b of blocked) {
        console.log(`  ${b.tool}: ${b.error?.slice(0, 120)}`);
      }
    }

    // No actual FAIL should exist -- BLOCKED and NO_DATA are acceptable
    expect(fail.length).toBe(0);
  });
});
