// Cloudflare MCP Server — JSON-RPC 2.0 on Cloudflare Workers
// Auth → Rate Limit → Zod Validation → Tool Execution

import { ZodError } from "zod";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { handleError, ToolExecutionError } from "./formatter/errors.js";
import { TOOL_SCHEMAS, type ToolName } from "./schemas/index.js";
import type { ToolResult, ToolError } from "./types/index.js";
import { CloudflareClient } from "./cloudflare/client.js";
import { TOOL_DESCRIPTIONS } from "./tools/descriptions.js";
import { authenticate, type HugrUser } from "./middleware/auth.js";
import { checkRateLimit } from "./middleware/rateLimit.js";

// Tool handler function type
export type ToolHandler = (
  params: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolResult>;

// Context passed to every tool handler
export interface ToolContext {
  cloudflare: CloudflareClient;
  user: HugrUser;
}

// Tool registry
const toolHandlers = new Map<ToolName, ToolHandler>();

export function registerTool(name: ToolName, handler: ToolHandler): void {
  toolHandlers.set(name, handler);
}

// Convert handler errors to clean ToolResult — graceful degradation
function errorToToolResult(error: unknown, toolName: string): ToolResult {
  const msg = error instanceof Error ? error.message : String(error);

  // Classify the error for user-friendly messaging
  let category: string;
  let explanation: string;
  let hint: string;

  if (error instanceof ToolExecutionError && error.code === "no_data") {
    category = "No Data";
    explanation = msg;
    hint = error.hint;
  } else if (msg.includes("403") || msg.includes("Forbidden") || msg.includes("Access denied")) {
    category = "Access Denied";
    explanation = `The Cloudflare API denied access for this operation. This typically means the feature requires a paid plan (e.g., Enterprise, Business) or the API token lacks the required permission scope.`;
    hint = "Check your Cloudflare plan tier and API token permissions in the Cloudflare dashboard.";
  } else if (msg.includes("401") || msg.includes("Unauthorized") || msg.includes("authentication failed")) {
    category = "Authentication Failed";
    explanation = `The Cloudflare API rejected the authentication credentials. The API token may be invalid, expired, or missing required scopes for this endpoint.`;
    hint = "Verify CLOUDFLARE_API_TOKEN is valid and has the necessary permission scopes.";
  } else if (msg.includes("404") || msg.includes("not found") || msg.includes("Not Found")) {
    category = "Not Found";
    explanation = `The requested resource was not found. The resource may not exist, or the endpoint may not be available on your plan.`;
    hint = "Verify the resource ID exists and you have the correct zone/account ID.";
  } else if (msg.includes("400") || msg.includes("Bad Request")) {
    category = "Invalid Request";
    explanation = `The Cloudflare API rejected the request parameters.`;
    hint = "Check the input parameters and try again with valid values.";
  } else if (msg.includes("429") || msg.includes("rate limit")) {
    category = "Rate Limited";
    explanation = `Cloudflare API rate limit exceeded.`;
    hint = "Wait a few minutes and retry.";
  } else if (msg.includes("timeout") || msg.includes("Timeout")) {
    category = "Timeout";
    explanation = `The request to Cloudflare API timed out.`;
    hint = "Try a more specific query or retry later.";
  } else if (msg.includes("Circuit breaker")) {
    category = "Circuit Breaker Open";
    explanation = `Too many recent failures for this endpoint.`;
    hint = "Wait 60 seconds for the circuit breaker to reset, then retry.";
  } else if (error instanceof ToolExecutionError) {
    category = "API Error";
    explanation = msg;
    hint = error.hint;
  } else {
    category = "Unavailable";
    explanation = `This operation could not be completed. ${msg.replace(/Cloudflare API \d+: /, "")}`;
    hint = "Verify your parameters and API token permissions, then retry.";
  }

  const content = [
    `## ${toolName} — ${category}`,
    ``,
    explanation,
    ``,
    `**Next steps:** ${hint}`,
  ].join("\n");

  return {
    content,
    hints: [hint],
  };
}

// === Tool registration ===
import { abuseCaseInvestigationHandler } from "./tools/tl_abuse_case_investigation/handler.js";
import { accessArchitectureLandscapeHandler } from "./tools/tl_access_architecture_landscape/handler.js";
import { accountSecurityInvestigationHandler } from "./tools/tl_account_security_investigation/handler.js";
import { addressMapAuditHandler } from "./tools/tl_address_map_audit/handler.js";
import { aiGovernanceAuditHandler } from "./tools/tl_ai_governance_audit/handler.js";
import { alertPolicyAuditHandler } from "./tools/tl_alert_policy_audit/handler.js";
import { apiEndpointGovernanceHandler } from "./tools/tl_api_endpoint_governance/handler.js";
import { batchIntelligenceEnrichmentHandler } from "./tools/tl_batch_intelligence_enrichment/handler.js";
import { bgpAnomalyInvestigationHandler } from "./tools/tl_bgp_anomaly_investigation/handler.js";
import { billingCostAnalysisHandler } from "./tools/tl_billing_cost_analysis/handler.js";
import { botDefenseTuningHandler } from "./tools/tl_bot_defense_tuning/handler.js";
import { broadcastDiagnosisHandler } from "./tools/tl_broadcast_diagnosis/handler.js";
import { buildPipelineInvestigationHandler } from "./tools/tl_build_pipeline_investigation/handler.js";
import { campaignIocInvestigationHandler } from "./tools/tl_campaign_ioc_investigation/handler.js";
import { clientSideThreatAnalysisHandler } from "./tools/tl_client_side_threat_analysis/handler.js";
import { cloudOnrampDiscoveryHandler } from "./tools/tl_cloud_onramp_discovery/handler.js";
import { connectivityInvestigationHandler } from "./tools/tl_connectivity_investigation/handler.js";
import { crawlFailureDiagnosisHandler } from "./tools/tl_crawl_failure_diagnosis/handler.js";
import { credentialLeakAssessmentHandler } from "./tools/tl_credential_leak_assessment/handler.js";
import { credentialRotationAuditHandler } from "./tools/tl_credential_rotation_audit/handler.js";
import { deploymentReadinessCheckHandler } from "./tools/tl_deployment_readiness_check/handler.js";
import { devicePostureTriageHandler } from "./tools/tl_device_posture_triage/handler.js";
import { dexBaselineAssessmentHandler } from "./tools/tl_dex_baseline_assessment/handler.js";
import { dlpComplianceMappingHandler } from "./tools/tl_dlp_compliance_mapping/handler.js";
import { dlpViolationTriageHandler } from "./tools/tl_dlp_violation_triage/handler.js";
import { dnsIncidentTriageHandler } from "./tools/tl_dns_incident_triage/handler.js";
import { dnsMigrationValidationHandler } from "./tools/tl_dns_migration_validation/handler.js";
import { domainPortfolioAuditHandler } from "./tools/tl_domain_portfolio_audit/handler.js";
import { emailAuthRemediationHandler } from "./tools/tl_email_auth_remediation/handler.js";
import { emailForwardingVerificationHandler } from "./tools/tl_email_forwarding_verification/handler.js";
import { embeddingReadinessCheckHandler } from "./tools/tl_embedding_readiness_check/handler.js";
import { emergencyNetworkTriageHandler } from "./tools/tl_emergency_network_triage/handler.js";
import { enrollmentInvestigationHandler } from "./tools/tl_enrollment_investigation/handler.js";
import { extractionMethodEvaluationHandler } from "./tools/tl_extraction_method_evaluation/handler.js";
import { firewallEffectivenessAuditHandler } from "./tools/tl_firewall_effectiveness_audit/handler.js";
import { fleetVersionComplianceHandler } from "./tools/tl_fleet_version_compliance/handler.js";
import { gatewayOperationsAuditHandler } from "./tools/tl_gateway_operations_audit/handler.js";
import { gatewayRuleAuditHandler } from "./tools/tl_gateway_rule_audit/handler.js";
import { hyperdrivePerformanceAuditHandler } from "./tools/tl_hyperdrive_performance_audit/handler.js";
import { identityIncidentTriageHandler } from "./tools/tl_identity_incident_triage/handler.js";
import { imageVariantAuditHandler } from "./tools/tl_image_variant_audit/handler.js";
import { incidentTriageHandler } from "./tools/tl_incident_triage/handler.js";
import { interconnectCapacityReviewHandler } from "./tools/tl_interconnect_capacity_review/handler.js";
import { livestreamReadinessHandler } from "./tools/tl_livestream_readiness/handler.js";
import { logDestinationReadinessHandler } from "./tools/tl_log_destination_readiness/handler.js";
import { meetingCompliancePackageHandler } from "./tools/tl_meeting_compliance_package/handler.js";
import { meetingIncidentTriageHandler } from "./tools/tl_meeting_incident_triage/handler.js";
import { modelCatalogExplorerHandler } from "./tools/tl_model_catalog_explorer/handler.js";
import { monetizationHealthCheckHandler } from "./tools/tl_monetization_health_check/handler.js";
import { networkInfrastructureAssessmentHandler } from "./tools/tl_network_infrastructure_assessment/handler.js";
import { onboardingReadinessCheckHandler } from "./tools/tl_onboarding_readiness_check/handler.js";
import { orgMigrationAssessmentHandler } from "./tools/tl_org_migration_assessment/handler.js";
import { pageSpeedBaselineHandler } from "./tools/tl_page_speed_baseline/handler.js";
import { pcapTrafficInvestigationHandler } from "./tools/tl_pcap_traffic_investigation/handler.js";
import { performanceRegressionAnalysisHandler } from "./tools/tl_performance_regression_analysis/handler.js";
import { phishingTakedownHandler } from "./tools/tl_phishing_takedown/handler.js";
import { pipelineInfrastructureSurveyHandler } from "./tools/tl_pipeline_infrastructure_survey/handler.js";
import { platformIncidentTriageHandler } from "./tools/tl_platform_incident_triage/handler.js";
import { poolTopologyAuditHandler } from "./tools/tl_pool_topology_audit/handler.js";
import { prefixOnboardingReadinessHandler } from "./tools/tl_prefix_onboarding_readiness/handler.js";
import { providerOutageDiagnosisHandler } from "./tools/tl_provider_outage_diagnosis/handler.js";
import { ragDeploymentMonitorHandler } from "./tools/tl_rag_deployment_monitor/handler.js";
import { resourceCatalogReviewHandler } from "./tools/tl_resource_catalog_review/handler.js";
import { resourceSharingAuditHandler } from "./tools/tl_resource_sharing_audit/handler.js";
import { rfiScopingHandler } from "./tools/tl_rfi_scoping/handler.js";
import { searchRelevanceDiagnosisHandler } from "./tools/tl_search_relevance_diagnosis/handler.js";
import { securityPostureAuditHandler } from "./tools/tl_security_posture_audit/handler.js";
import { siteOnboardingAssessmentHandler } from "./tools/tl_site_onboarding_assessment/handler.js";
import { spectrumProxyAuditHandler } from "./tools/tl_spectrum_proxy_audit/handler.js";
import { sreAlertInvestigationHandler } from "./tools/tl_sre_alert_investigation/handler.js";
import { sslValidationDiagnosisHandler } from "./tools/tl_ssl_validation_diagnosis/handler.js";
import { storageUsageAnalysisHandler } from "./tools/tl_storage_usage_analysis/handler.js";
import { strategicSecurityReportHandler } from "./tools/tl_strategic_security_report/handler.js";
import { tenantHostnameReadinessHandler } from "./tools/tl_tenant_hostname_readiness/handler.js";
import { threatTriageHandler } from "./tools/tl_threat_triage/handler.js";
import { vectorIndexAuditHandler } from "./tools/tl_vector_index_audit/handler.js";
import { wafIncidentTriageHandler } from "./tools/tl_waf_incident_triage/handler.js";
import { wafRuleInvestigationHandler } from "./tools/tl_waf_rule_investigation/handler.js";
import { waitingRoomReadinessHandler } from "./tools/tl_waiting_room_readiness/handler.js";
import { web3GatewayReadinessHandler } from "./tools/tl_web3_gateway_readiness/handler.js";
import { weeklyThreatLandscapeHandler } from "./tools/tl_weekly_threat_landscape/handler.js";
import { workerDependencyDiagnosisHandler } from "./tools/tl_worker_dependency_diagnosis/handler.js";
import { zarazMigrationReadinessHandler } from "./tools/tl_zaraz_migration_readiness/handler.js";
import { zoneReadinessCheckHandler } from "./tools/tl_zone_readiness_check/handler.js";

registerTool("cf_abuse_case_investigation", abuseCaseInvestigationHandler);
registerTool("cf_access_architecture_landscape", accessArchitectureLandscapeHandler);
registerTool("cf_account_security_investigation", accountSecurityInvestigationHandler);
registerTool("cf_address_map_audit", addressMapAuditHandler);
registerTool("cf_ai_governance_audit", aiGovernanceAuditHandler);
registerTool("cf_alert_policy_audit", alertPolicyAuditHandler);
registerTool("cf_api_endpoint_governance", apiEndpointGovernanceHandler);
registerTool("cf_batch_intelligence_enrichment", batchIntelligenceEnrichmentHandler);
registerTool("cf_bgp_anomaly_investigation", bgpAnomalyInvestigationHandler);
registerTool("cf_billing_cost_analysis", billingCostAnalysisHandler);
registerTool("cf_bot_defense_tuning", botDefenseTuningHandler);
registerTool("cf_broadcast_diagnosis", broadcastDiagnosisHandler);
registerTool("cf_build_pipeline_investigation", buildPipelineInvestigationHandler);
registerTool("cf_campaign_ioc_investigation", campaignIocInvestigationHandler);
registerTool("cf_client_side_threat_analysis", clientSideThreatAnalysisHandler);
registerTool("cf_cloud_onramp_discovery", cloudOnrampDiscoveryHandler);
registerTool("cf_connectivity_investigation", connectivityInvestigationHandler);
registerTool("cf_crawl_failure_diagnosis", crawlFailureDiagnosisHandler);
registerTool("cf_credential_leak_assessment", credentialLeakAssessmentHandler);
registerTool("cf_credential_rotation_audit", credentialRotationAuditHandler);
registerTool("cf_deployment_readiness_check", deploymentReadinessCheckHandler);
registerTool("cf_device_posture_triage", devicePostureTriageHandler);
registerTool("cf_dex_baseline_assessment", dexBaselineAssessmentHandler);
registerTool("cf_dlp_compliance_mapping", dlpComplianceMappingHandler);
registerTool("cf_dlp_violation_triage", dlpViolationTriageHandler);
registerTool("cf_dns_incident_triage", dnsIncidentTriageHandler);
registerTool("cf_dns_migration_validation", dnsMigrationValidationHandler);
registerTool("cf_domain_portfolio_audit", domainPortfolioAuditHandler);
registerTool("cf_email_auth_remediation", emailAuthRemediationHandler);
registerTool("cf_email_forwarding_verification", emailForwardingVerificationHandler);
registerTool("cf_embedding_readiness_check", embeddingReadinessCheckHandler);
registerTool("cf_emergency_network_triage", emergencyNetworkTriageHandler);
registerTool("cf_enrollment_investigation", enrollmentInvestigationHandler);
registerTool("cf_extraction_method_evaluation", extractionMethodEvaluationHandler);
registerTool("cf_firewall_effectiveness_audit", firewallEffectivenessAuditHandler);
registerTool("cf_fleet_version_compliance", fleetVersionComplianceHandler);
registerTool("cf_gateway_operations_audit", gatewayOperationsAuditHandler);
registerTool("cf_gateway_rule_audit", gatewayRuleAuditHandler);
registerTool("cf_hyperdrive_performance_audit", hyperdrivePerformanceAuditHandler);
registerTool("cf_identity_incident_triage", identityIncidentTriageHandler);
registerTool("cf_image_variant_audit", imageVariantAuditHandler);
registerTool("cf_incident_triage", incidentTriageHandler);
registerTool("cf_interconnect_capacity_review", interconnectCapacityReviewHandler);
registerTool("cf_livestream_readiness", livestreamReadinessHandler);
registerTool("cf_log_destination_readiness", logDestinationReadinessHandler);
registerTool("cf_meeting_compliance_package", meetingCompliancePackageHandler);
registerTool("cf_meeting_incident_triage", meetingIncidentTriageHandler);
registerTool("cf_model_catalog_explorer", modelCatalogExplorerHandler);
registerTool("cf_monetization_health_check", monetizationHealthCheckHandler);
registerTool("cf_network_infrastructure_assessment", networkInfrastructureAssessmentHandler);
registerTool("cf_onboarding_readiness_check", onboardingReadinessCheckHandler);
registerTool("cf_org_migration_assessment", orgMigrationAssessmentHandler);
registerTool("cf_page_speed_baseline", pageSpeedBaselineHandler);
registerTool("cf_pcap_traffic_investigation", pcapTrafficInvestigationHandler);
registerTool("cf_performance_regression_analysis", performanceRegressionAnalysisHandler);
registerTool("cf_phishing_takedown", phishingTakedownHandler);
registerTool("cf_pipeline_infrastructure_survey", pipelineInfrastructureSurveyHandler);
registerTool("cf_platform_incident_triage", platformIncidentTriageHandler);
registerTool("cf_pool_topology_audit", poolTopologyAuditHandler);
registerTool("cf_prefix_onboarding_readiness", prefixOnboardingReadinessHandler);
registerTool("cf_provider_outage_diagnosis", providerOutageDiagnosisHandler);
registerTool("cf_rag_deployment_monitor", ragDeploymentMonitorHandler);
registerTool("cf_resource_catalog_review", resourceCatalogReviewHandler);
registerTool("cf_resource_sharing_audit", resourceSharingAuditHandler);
registerTool("cf_rfi_scoping", rfiScopingHandler);
registerTool("cf_search_relevance_diagnosis", searchRelevanceDiagnosisHandler);
registerTool("cf_security_posture_audit", securityPostureAuditHandler);
registerTool("cf_site_onboarding_assessment", siteOnboardingAssessmentHandler);
registerTool("cf_spectrum_proxy_audit", spectrumProxyAuditHandler);
registerTool("cf_sre_alert_investigation", sreAlertInvestigationHandler);
registerTool("cf_ssl_validation_diagnosis", sslValidationDiagnosisHandler);
registerTool("cf_storage_usage_analysis", storageUsageAnalysisHandler);
registerTool("cf_strategic_security_report", strategicSecurityReportHandler);
registerTool("cf_tenant_hostname_readiness", tenantHostnameReadinessHandler);
registerTool("cf_threat_triage", threatTriageHandler);
registerTool("cf_vector_index_audit", vectorIndexAuditHandler);
registerTool("cf_waf_incident_triage", wafIncidentTriageHandler);
registerTool("cf_waf_rule_investigation", wafRuleInvestigationHandler);
registerTool("cf_waiting_room_readiness", waitingRoomReadinessHandler);
registerTool("cf_web3_gateway_readiness", web3GatewayReadinessHandler);
registerTool("cf_weekly_threat_landscape", weeklyThreatLandscapeHandler);
registerTool("cf_worker_dependency_diagnosis", workerDependencyDiagnosisHandler);
registerTool("cf_zaraz_migration_readiness", zarazMigrationReadinessHandler);
registerTool("cf_zone_readiness_check", zoneReadinessCheckHandler);

// Main request handler
export async function handleRequest(
  request: Request,
  env: Record<string, unknown>,
): Promise<Response> {
  // CORS
  if (request.method === "OPTIONS") {
    return corsResponse();
  }

  let requestId: string | number | null = null;

  try {
    // 1. Authenticate (HuGR API key + Cloudflare token)
    const user = authenticate(request, env);

    // 2. Parse MCP request
    const body = (await request.json()) as {
      method?: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
      id?: string | number;
    };
    requestId = body.id ?? null;

    // Handle MCP protocol methods
    if (body.method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: {
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
          },
          capabilities: {
            tools: {},
          },
        },
      });
    }

    if (body.method === "tools/list") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          tools: listTools(),
        },
      });
    }

    if (body.method === "tools/call") {
      const toolName = body.params?.name as ToolName | undefined;
      const toolArgs = body.params?.arguments ?? {};

      if (!toolName || !toolHandlers.has(toolName)) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: body.id,
          error: {
            code: -32601,
            message: `Unknown tool: '${toolName}'. Available: ${[...toolHandlers.keys()].join(", ")}`,
          },
        });
      }

      // Rate limit + tier check (free users blocked from premium tools)
      checkRateLimit(user.id, user.tier, toolName);

      // Validate input via Zod schema
      const schema = TOOL_SCHEMAS[toolName];
      const parsed = schema.parse(toolArgs);

      // Build context
      const ctx: ToolContext = {
        cloudflare: new CloudflareClient({ apiToken: user.cloudflareToken }),
        user,
      };

      // Execute tool — graceful degradation: never crash, always return ToolResult
      let result: ToolResult;
      try {
        result = await toolHandlers.get(toolName)!(
          parsed as Record<string, unknown>,
          ctx,
        );
      } catch (toolError) {
        // Convert any handler error into a clean ToolResult instead of crashing.
        // This ensures the MCP client always gets a successful JSON-RPC response
        // with an informative message, never a -32603/-32000 error.
        result = errorToToolResult(toolError, toolName);
      }

      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          content: [{ type: "text", text: result.content }],
          isError: false,
        },
      });
    }

    // Unknown method
    return jsonResponse({
      jsonrpc: "2.0",
      id: body.id,
      error: { code: -32601, message: `Method not found: ${body.method}` },
    });
  } catch (error) {
    if (error instanceof ToolExecutionError) {
      const toolError = handleError(error);
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: requestId,
          error: {
            code: -32000,
            message: toolError.message,
            data: toolError,
          },
        },
        errorStatusCode(toolError),
      );
    }

    // Zod validation errors
    if (error instanceof ZodError) {
      const details = error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: requestId,
          error: {
            code: -32602,
            message: `Invalid params: ${details}`,
            data: {
              error: "invalid_params",
              message: `Invalid params: ${details}`,
              hint: "Check tool parameters. Use tools/list to see the input schema.",
            },
          },
        },
        400,
      );
    }

    // JSON parse errors (invalid request body)
    if (error instanceof SyntaxError) {
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: requestId,
          error: {
            code: -32700,
            message: "Parse error: invalid JSON in request body.",
            data: {
              error: "parse_error",
              message: "Request body is not valid JSON.",
              hint: "Ensure the request body is valid JSON with Content-Type: application/json.",
            },
          },
        },
        400,
      );
    }

    // Catch-all — never expose internals
    const safeError = handleError(error);
    const status = errorStatusCode(safeError);
    return jsonResponse(
      {
        jsonrpc: "2.0",
        id: requestId,
        error: { code: -32603, message: safeError.message, data: safeError },
      },
      status === 400 ? 500 : status,
    );
  }
}

function listTools(): Array<{
  name: string;
  description: string;
  inputSchema: unknown;
}> {
  const tools: Array<{
    name: string;
    description: string;
    inputSchema: unknown;
  }> = [];

  for (const [name] of toolHandlers) {
    const schema = TOOL_SCHEMAS[name];
    tools.push({
      name,
      description: TOOL_DESCRIPTIONS[name],
      inputSchema: schema,
    });
  }

  return tools;
}

function errorStatusCode(error: ToolError): number {
  switch (error.error) {
    case "auth_missing":
    case "auth_failed":
      return 401;
    case "forbidden":
    case "tier_restricted":
      return 403;
    case "rate_limited":
      return 429;
    default:
      return 400;
  }
}

function jsonResponse(data: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, CF-API-TOKEN",
    },
  });
}

function corsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, CF-API-TOKEN",
      "Access-Control-Max-Age": "86400",
    },
  });
}
