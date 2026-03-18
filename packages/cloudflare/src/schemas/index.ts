// Central schema registry — auto-generated from tool schemas
// Each tool defines its Zod schema in tools/<tool_id>/schema.ts

import { AbuseCaseInvestigationInput } from "../tools/tl_abuse_case_investigation/schema.js";
import { AccessArchitectureLandscapeInput } from "../tools/tl_access_architecture_landscape/schema.js";
import { AccountSecurityInvestigationInput } from "../tools/tl_account_security_investigation/schema.js";
import { AddressMapAuditInput } from "../tools/tl_address_map_audit/schema.js";
import { AiGovernanceAuditInput } from "../tools/tl_ai_governance_audit/schema.js";
import { AlertPolicyAuditInput } from "../tools/tl_alert_policy_audit/schema.js";
import { ApiEndpointGovernanceInput } from "../tools/tl_api_endpoint_governance/schema.js";
import { BatchIntelligenceEnrichmentInput } from "../tools/tl_batch_intelligence_enrichment/schema.js";
import { BgpAnomalyInvestigationInput } from "../tools/tl_bgp_anomaly_investigation/schema.js";
import { BillingCostAnalysisInput } from "../tools/tl_billing_cost_analysis/schema.js";
import { BotDefenseTuningInput } from "../tools/tl_bot_defense_tuning/schema.js";
import { BroadcastDiagnosisInput } from "../tools/tl_broadcast_diagnosis/schema.js";
import { BuildPipelineInvestigationInput } from "../tools/tl_build_pipeline_investigation/schema.js";
import { CampaignIocInvestigationInput } from "../tools/tl_campaign_ioc_investigation/schema.js";
import { ClientSideThreatAnalysisInput } from "../tools/tl_client_side_threat_analysis/schema.js";
import { CloudOnrampDiscoveryInput } from "../tools/tl_cloud_onramp_discovery/schema.js";
import { ConnectivityInvestigationInput } from "../tools/tl_connectivity_investigation/schema.js";
import { CrawlFailureDiagnosisInput } from "../tools/tl_crawl_failure_diagnosis/schema.js";
import { CredentialLeakAssessmentInput } from "../tools/tl_credential_leak_assessment/schema.js";
import { CredentialRotationAuditInput } from "../tools/tl_credential_rotation_audit/schema.js";
import { DeploymentReadinessCheckInput } from "../tools/tl_deployment_readiness_check/schema.js";
import { DevicePostureTriageInput } from "../tools/tl_device_posture_triage/schema.js";
import { DexBaselineAssessmentInput } from "../tools/tl_dex_baseline_assessment/schema.js";
import { DlpComplianceMappingInput } from "../tools/tl_dlp_compliance_mapping/schema.js";
import { DlpViolationTriageInput } from "../tools/tl_dlp_violation_triage/schema.js";
import { DnsIncidentTriageInput } from "../tools/tl_dns_incident_triage/schema.js";
import { DnsMigrationValidationInput } from "../tools/tl_dns_migration_validation/schema.js";
import { DomainPortfolioAuditInput } from "../tools/tl_domain_portfolio_audit/schema.js";
import { EmailAuthRemediationInput } from "../tools/tl_email_auth_remediation/schema.js";
import { EmailForwardingVerificationInput } from "../tools/tl_email_forwarding_verification/schema.js";
import { EmbeddingReadinessCheckInput } from "../tools/tl_embedding_readiness_check/schema.js";
import { EmergencyNetworkTriageInput } from "../tools/tl_emergency_network_triage/schema.js";
import { EnrollmentInvestigationInput } from "../tools/tl_enrollment_investigation/schema.js";
import { ExtractionMethodEvaluationInput } from "../tools/tl_extraction_method_evaluation/schema.js";
import { FirewallEffectivenessAuditInput } from "../tools/tl_firewall_effectiveness_audit/schema.js";
import { FleetVersionComplianceInput } from "../tools/tl_fleet_version_compliance/schema.js";
import { GatewayOperationsAuditInput } from "../tools/tl_gateway_operations_audit/schema.js";
import { GatewayRuleAuditInput } from "../tools/tl_gateway_rule_audit/schema.js";
import { HyperdrivePerformanceAuditInput } from "../tools/tl_hyperdrive_performance_audit/schema.js";
import { IdentityIncidentTriageInput } from "../tools/tl_identity_incident_triage/schema.js";
import { ImageVariantAuditInput } from "../tools/tl_image_variant_audit/schema.js";
import { IncidentTriageInput } from "../tools/tl_incident_triage/schema.js";
import { InterconnectCapacityReviewInput } from "../tools/tl_interconnect_capacity_review/schema.js";
import { LivestreamReadinessInput } from "../tools/tl_livestream_readiness/schema.js";
import { LogDestinationReadinessInput } from "../tools/tl_log_destination_readiness/schema.js";
import { MeetingCompliancePackageInput } from "../tools/tl_meeting_compliance_package/schema.js";
import { MeetingIncidentTriageInput } from "../tools/tl_meeting_incident_triage/schema.js";
import { ModelCatalogExplorerInput } from "../tools/tl_model_catalog_explorer/schema.js";
import { MonetizationHealthCheckInput } from "../tools/tl_monetization_health_check/schema.js";
import { NetworkInfrastructureAssessmentInput } from "../tools/tl_network_infrastructure_assessment/schema.js";
import { OnboardingReadinessCheckInput } from "../tools/tl_onboarding_readiness_check/schema.js";
import { OrgMigrationAssessmentInput } from "../tools/tl_org_migration_assessment/schema.js";
import { PageSpeedBaselineInput } from "../tools/tl_page_speed_baseline/schema.js";
import { PcapTrafficInvestigationInput } from "../tools/tl_pcap_traffic_investigation/schema.js";
import { PerformanceRegressionAnalysisInput } from "../tools/tl_performance_regression_analysis/schema.js";
import { PhishingTakedownInput } from "../tools/tl_phishing_takedown/schema.js";
import { PipelineInfrastructureSurveyInput } from "../tools/tl_pipeline_infrastructure_survey/schema.js";
import { PlatformIncidentTriageInput } from "../tools/tl_platform_incident_triage/schema.js";
import { PoolTopologyAuditInput } from "../tools/tl_pool_topology_audit/schema.js";
import { PrefixOnboardingReadinessInput } from "../tools/tl_prefix_onboarding_readiness/schema.js";
import { ProviderOutageDiagnosisInput } from "../tools/tl_provider_outage_diagnosis/schema.js";
import { RagDeploymentMonitorInput } from "../tools/tl_rag_deployment_monitor/schema.js";
import { ResourceCatalogReviewInput } from "../tools/tl_resource_catalog_review/schema.js";
import { ResourceSharingAuditInput } from "../tools/tl_resource_sharing_audit/schema.js";
import { RfiScopingInput } from "../tools/tl_rfi_scoping/schema.js";
import { SearchRelevanceDiagnosisInput } from "../tools/tl_search_relevance_diagnosis/schema.js";
import { SecurityPostureAuditInput } from "../tools/tl_security_posture_audit/schema.js";
import { SiteOnboardingAssessmentInput } from "../tools/tl_site_onboarding_assessment/schema.js";
import { SpectrumProxyAuditInput } from "../tools/tl_spectrum_proxy_audit/schema.js";
import { SreAlertInvestigationInput } from "../tools/tl_sre_alert_investigation/schema.js";
import { SslValidationDiagnosisInput } from "../tools/tl_ssl_validation_diagnosis/schema.js";
import { StorageUsageAnalysisInput } from "../tools/tl_storage_usage_analysis/schema.js";
import { StrategicSecurityReportInput } from "../tools/tl_strategic_security_report/schema.js";
import { TenantHostnameReadinessInput } from "../tools/tl_tenant_hostname_readiness/schema.js";
import { ThreatTriageInput } from "../tools/tl_threat_triage/schema.js";
import { VectorIndexAuditInput } from "../tools/tl_vector_index_audit/schema.js";
import { WafIncidentTriageInput } from "../tools/tl_waf_incident_triage/schema.js";
import { WafRuleInvestigationInput } from "../tools/tl_waf_rule_investigation/schema.js";
import { WaitingRoomReadinessInput } from "../tools/tl_waiting_room_readiness/schema.js";
import { Web3GatewayReadinessInput } from "../tools/tl_web3_gateway_readiness/schema.js";
import { WeeklyThreatLandscapeInput } from "../tools/tl_weekly_threat_landscape/schema.js";
import { WorkerDependencyDiagnosisInput } from "../tools/tl_worker_dependency_diagnosis/schema.js";
import { ZarazMigrationReadinessInput } from "../tools/tl_zaraz_migration_readiness/schema.js";
import { ZoneReadinessCheckInput } from "../tools/tl_zone_readiness_check/schema.js";

// === Schema registry ===
export const TOOL_SCHEMAS = {
  cf_abuse_case_investigation: AbuseCaseInvestigationInput,
  cf_access_architecture_landscape: AccessArchitectureLandscapeInput,
  cf_account_security_investigation: AccountSecurityInvestigationInput,
  cf_address_map_audit: AddressMapAuditInput,
  cf_ai_governance_audit: AiGovernanceAuditInput,
  cf_alert_policy_audit: AlertPolicyAuditInput,
  cf_api_endpoint_governance: ApiEndpointGovernanceInput,
  cf_batch_intelligence_enrichment: BatchIntelligenceEnrichmentInput,
  cf_bgp_anomaly_investigation: BgpAnomalyInvestigationInput,
  cf_billing_cost_analysis: BillingCostAnalysisInput,
  cf_bot_defense_tuning: BotDefenseTuningInput,
  cf_broadcast_diagnosis: BroadcastDiagnosisInput,
  cf_build_pipeline_investigation: BuildPipelineInvestigationInput,
  cf_campaign_ioc_investigation: CampaignIocInvestigationInput,
  cf_client_side_threat_analysis: ClientSideThreatAnalysisInput,
  cf_cloud_onramp_discovery: CloudOnrampDiscoveryInput,
  cf_connectivity_investigation: ConnectivityInvestigationInput,
  cf_crawl_failure_diagnosis: CrawlFailureDiagnosisInput,
  cf_credential_leak_assessment: CredentialLeakAssessmentInput,
  cf_credential_rotation_audit: CredentialRotationAuditInput,
  cf_deployment_readiness_check: DeploymentReadinessCheckInput,
  cf_device_posture_triage: DevicePostureTriageInput,
  cf_dex_baseline_assessment: DexBaselineAssessmentInput,
  cf_dlp_compliance_mapping: DlpComplianceMappingInput,
  cf_dlp_violation_triage: DlpViolationTriageInput,
  cf_dns_incident_triage: DnsIncidentTriageInput,
  cf_dns_migration_validation: DnsMigrationValidationInput,
  cf_domain_portfolio_audit: DomainPortfolioAuditInput,
  cf_email_auth_remediation: EmailAuthRemediationInput,
  cf_email_forwarding_verification: EmailForwardingVerificationInput,
  cf_embedding_readiness_check: EmbeddingReadinessCheckInput,
  cf_emergency_network_triage: EmergencyNetworkTriageInput,
  cf_enrollment_investigation: EnrollmentInvestigationInput,
  cf_extraction_method_evaluation: ExtractionMethodEvaluationInput,
  cf_firewall_effectiveness_audit: FirewallEffectivenessAuditInput,
  cf_fleet_version_compliance: FleetVersionComplianceInput,
  cf_gateway_operations_audit: GatewayOperationsAuditInput,
  cf_gateway_rule_audit: GatewayRuleAuditInput,
  cf_hyperdrive_performance_audit: HyperdrivePerformanceAuditInput,
  cf_identity_incident_triage: IdentityIncidentTriageInput,
  cf_image_variant_audit: ImageVariantAuditInput,
  cf_incident_triage: IncidentTriageInput,
  cf_interconnect_capacity_review: InterconnectCapacityReviewInput,
  cf_livestream_readiness: LivestreamReadinessInput,
  cf_log_destination_readiness: LogDestinationReadinessInput,
  cf_meeting_compliance_package: MeetingCompliancePackageInput,
  cf_meeting_incident_triage: MeetingIncidentTriageInput,
  cf_model_catalog_explorer: ModelCatalogExplorerInput,
  cf_monetization_health_check: MonetizationHealthCheckInput,
  cf_network_infrastructure_assessment: NetworkInfrastructureAssessmentInput,
  cf_onboarding_readiness_check: OnboardingReadinessCheckInput,
  cf_org_migration_assessment: OrgMigrationAssessmentInput,
  cf_page_speed_baseline: PageSpeedBaselineInput,
  cf_pcap_traffic_investigation: PcapTrafficInvestigationInput,
  cf_performance_regression_analysis: PerformanceRegressionAnalysisInput,
  cf_phishing_takedown: PhishingTakedownInput,
  cf_pipeline_infrastructure_survey: PipelineInfrastructureSurveyInput,
  cf_platform_incident_triage: PlatformIncidentTriageInput,
  cf_pool_topology_audit: PoolTopologyAuditInput,
  cf_prefix_onboarding_readiness: PrefixOnboardingReadinessInput,
  cf_provider_outage_diagnosis: ProviderOutageDiagnosisInput,
  cf_rag_deployment_monitor: RagDeploymentMonitorInput,
  cf_resource_catalog_review: ResourceCatalogReviewInput,
  cf_resource_sharing_audit: ResourceSharingAuditInput,
  cf_rfi_scoping: RfiScopingInput,
  cf_search_relevance_diagnosis: SearchRelevanceDiagnosisInput,
  cf_security_posture_audit: SecurityPostureAuditInput,
  cf_site_onboarding_assessment: SiteOnboardingAssessmentInput,
  cf_spectrum_proxy_audit: SpectrumProxyAuditInput,
  cf_sre_alert_investigation: SreAlertInvestigationInput,
  cf_ssl_validation_diagnosis: SslValidationDiagnosisInput,
  cf_storage_usage_analysis: StorageUsageAnalysisInput,
  cf_strategic_security_report: StrategicSecurityReportInput,
  cf_tenant_hostname_readiness: TenantHostnameReadinessInput,
  cf_threat_triage: ThreatTriageInput,
  cf_vector_index_audit: VectorIndexAuditInput,
  cf_waf_incident_triage: WafIncidentTriageInput,
  cf_waf_rule_investigation: WafRuleInvestigationInput,
  cf_waiting_room_readiness: WaitingRoomReadinessInput,
  cf_web3_gateway_readiness: Web3GatewayReadinessInput,
  cf_weekly_threat_landscape: WeeklyThreatLandscapeInput,
  cf_worker_dependency_diagnosis: WorkerDependencyDiagnosisInput,
  cf_zaraz_migration_readiness: ZarazMigrationReadinessInput,
  cf_zone_readiness_check: ZoneReadinessCheckInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;
