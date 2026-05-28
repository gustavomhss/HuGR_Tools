// Aggregator only — descriptions live colocated with each tool in tl_*/meta.ts.
// Distributed on 2026-05-28 to eliminate the 1016-LOC god-dict.
// See docs/architecture/MIGRATION_PLAYBOOK.md (Superfile rules).

import type { ToolName } from "../schemas/index.js";

import { meta as m_abuse_case_investigation } from "./tl_abuse_case_investigation/meta.js";
import { meta as m_access_architecture_landscape } from "./tl_access_architecture_landscape/meta.js";
import { meta as m_account_security_investigation } from "./tl_account_security_investigation/meta.js";
import { meta as m_address_map_audit } from "./tl_address_map_audit/meta.js";
import { meta as m_ai_governance_audit } from "./tl_ai_governance_audit/meta.js";
import { meta as m_alert_policy_audit } from "./tl_alert_policy_audit/meta.js";
import { meta as m_api_endpoint_governance } from "./tl_api_endpoint_governance/meta.js";
import { meta as m_batch_intelligence_enrichment } from "./tl_batch_intelligence_enrichment/meta.js";
import { meta as m_bgp_anomaly_investigation } from "./tl_bgp_anomaly_investigation/meta.js";
import { meta as m_billing_cost_analysis } from "./tl_billing_cost_analysis/meta.js";
import { meta as m_bot_defense_tuning } from "./tl_bot_defense_tuning/meta.js";
import { meta as m_broadcast_diagnosis } from "./tl_broadcast_diagnosis/meta.js";
import { meta as m_build_pipeline_investigation } from "./tl_build_pipeline_investigation/meta.js";
import { meta as m_campaign_ioc_investigation } from "./tl_campaign_ioc_investigation/meta.js";
import { meta as m_client_side_threat_analysis } from "./tl_client_side_threat_analysis/meta.js";
import { meta as m_cloud_onramp_discovery } from "./tl_cloud_onramp_discovery/meta.js";
import { meta as m_connectivity_investigation } from "./tl_connectivity_investigation/meta.js";
import { meta as m_crawl_failure_diagnosis } from "./tl_crawl_failure_diagnosis/meta.js";
import { meta as m_credential_leak_assessment } from "./tl_credential_leak_assessment/meta.js";
import { meta as m_credential_rotation_audit } from "./tl_credential_rotation_audit/meta.js";
import { meta as m_deployment_readiness_check } from "./tl_deployment_readiness_check/meta.js";
import { meta as m_device_posture_triage } from "./tl_device_posture_triage/meta.js";
import { meta as m_dex_baseline_assessment } from "./tl_dex_baseline_assessment/meta.js";
import { meta as m_dlp_compliance_mapping } from "./tl_dlp_compliance_mapping/meta.js";
import { meta as m_dlp_violation_triage } from "./tl_dlp_violation_triage/meta.js";
import { meta as m_dns_incident_triage } from "./tl_dns_incident_triage/meta.js";
import { meta as m_dns_migration_validation } from "./tl_dns_migration_validation/meta.js";
import { meta as m_domain_portfolio_audit } from "./tl_domain_portfolio_audit/meta.js";
import { meta as m_email_auth_remediation } from "./tl_email_auth_remediation/meta.js";
import { meta as m_email_forwarding_verification } from "./tl_email_forwarding_verification/meta.js";
import { meta as m_embedding_readiness_check } from "./tl_embedding_readiness_check/meta.js";
import { meta as m_emergency_network_triage } from "./tl_emergency_network_triage/meta.js";
import { meta as m_enrollment_investigation } from "./tl_enrollment_investigation/meta.js";
import { meta as m_extraction_method_evaluation } from "./tl_extraction_method_evaluation/meta.js";
import { meta as m_firewall_effectiveness_audit } from "./tl_firewall_effectiveness_audit/meta.js";
import { meta as m_fleet_version_compliance } from "./tl_fleet_version_compliance/meta.js";
import { meta as m_gateway_operations_audit } from "./tl_gateway_operations_audit/meta.js";
import { meta as m_gateway_rule_audit } from "./tl_gateway_rule_audit/meta.js";
import { meta as m_hyperdrive_performance_audit } from "./tl_hyperdrive_performance_audit/meta.js";
import { meta as m_identity_incident_triage } from "./tl_identity_incident_triage/meta.js";
import { meta as m_image_variant_audit } from "./tl_image_variant_audit/meta.js";
import { meta as m_incident_triage } from "./tl_incident_triage/meta.js";
import { meta as m_interconnect_capacity_review } from "./tl_interconnect_capacity_review/meta.js";
import { meta as m_livestream_readiness } from "./tl_livestream_readiness/meta.js";
import { meta as m_log_destination_readiness } from "./tl_log_destination_readiness/meta.js";
import { meta as m_meeting_compliance_package } from "./tl_meeting_compliance_package/meta.js";
import { meta as m_meeting_incident_triage } from "./tl_meeting_incident_triage/meta.js";
import { meta as m_model_catalog_explorer } from "./tl_model_catalog_explorer/meta.js";
import { meta as m_monetization_health_check } from "./tl_monetization_health_check/meta.js";
import { meta as m_network_infrastructure_assessment } from "./tl_network_infrastructure_assessment/meta.js";
import { meta as m_onboarding_readiness_check } from "./tl_onboarding_readiness_check/meta.js";
import { meta as m_org_migration_assessment } from "./tl_org_migration_assessment/meta.js";
import { meta as m_page_speed_baseline } from "./tl_page_speed_baseline/meta.js";
import { meta as m_pcap_traffic_investigation } from "./tl_pcap_traffic_investigation/meta.js";
import { meta as m_performance_regression_analysis } from "./tl_performance_regression_analysis/meta.js";
import { meta as m_phishing_takedown } from "./tl_phishing_takedown/meta.js";
import { meta as m_pipeline_infrastructure_survey } from "./tl_pipeline_infrastructure_survey/meta.js";
import { meta as m_platform_incident_triage } from "./tl_platform_incident_triage/meta.js";
import { meta as m_pool_topology_audit } from "./tl_pool_topology_audit/meta.js";
import { meta as m_prefix_onboarding_readiness } from "./tl_prefix_onboarding_readiness/meta.js";
import { meta as m_provider_outage_diagnosis } from "./tl_provider_outage_diagnosis/meta.js";
import { meta as m_rag_deployment_monitor } from "./tl_rag_deployment_monitor/meta.js";
import { meta as m_resource_catalog_review } from "./tl_resource_catalog_review/meta.js";
import { meta as m_resource_sharing_audit } from "./tl_resource_sharing_audit/meta.js";
import { meta as m_rfi_scoping } from "./tl_rfi_scoping/meta.js";
import { meta as m_search_relevance_diagnosis } from "./tl_search_relevance_diagnosis/meta.js";
import { meta as m_security_posture_audit } from "./tl_security_posture_audit/meta.js";
import { meta as m_site_onboarding_assessment } from "./tl_site_onboarding_assessment/meta.js";
import { meta as m_spectrum_proxy_audit } from "./tl_spectrum_proxy_audit/meta.js";
import { meta as m_sre_alert_investigation } from "./tl_sre_alert_investigation/meta.js";
import { meta as m_ssl_validation_diagnosis } from "./tl_ssl_validation_diagnosis/meta.js";
import { meta as m_storage_usage_analysis } from "./tl_storage_usage_analysis/meta.js";
import { meta as m_strategic_security_report } from "./tl_strategic_security_report/meta.js";
import { meta as m_tenant_hostname_readiness } from "./tl_tenant_hostname_readiness/meta.js";
import { meta as m_threat_triage } from "./tl_threat_triage/meta.js";
import { meta as m_vector_index_audit } from "./tl_vector_index_audit/meta.js";
import { meta as m_waf_incident_triage } from "./tl_waf_incident_triage/meta.js";
import { meta as m_waf_rule_investigation } from "./tl_waf_rule_investigation/meta.js";
import { meta as m_waiting_room_readiness } from "./tl_waiting_room_readiness/meta.js";
import { meta as m_web3_gateway_readiness } from "./tl_web3_gateway_readiness/meta.js";
import { meta as m_weekly_threat_landscape } from "./tl_weekly_threat_landscape/meta.js";
import { meta as m_worker_dependency_diagnosis } from "./tl_worker_dependency_diagnosis/meta.js";
import { meta as m_zaraz_migration_readiness } from "./tl_zaraz_migration_readiness/meta.js";
import { meta as m_zone_readiness_check } from "./tl_zone_readiness_check/meta.js";

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  cf_abuse_case_investigation: m_abuse_case_investigation.description,
  cf_access_architecture_landscape: m_access_architecture_landscape.description,
  cf_account_security_investigation: m_account_security_investigation.description,
  cf_address_map_audit: m_address_map_audit.description,
  cf_ai_governance_audit: m_ai_governance_audit.description,
  cf_alert_policy_audit: m_alert_policy_audit.description,
  cf_api_endpoint_governance: m_api_endpoint_governance.description,
  cf_batch_intelligence_enrichment: m_batch_intelligence_enrichment.description,
  cf_bgp_anomaly_investigation: m_bgp_anomaly_investigation.description,
  cf_billing_cost_analysis: m_billing_cost_analysis.description,
  cf_bot_defense_tuning: m_bot_defense_tuning.description,
  cf_broadcast_diagnosis: m_broadcast_diagnosis.description,
  cf_build_pipeline_investigation: m_build_pipeline_investigation.description,
  cf_campaign_ioc_investigation: m_campaign_ioc_investigation.description,
  cf_client_side_threat_analysis: m_client_side_threat_analysis.description,
  cf_cloud_onramp_discovery: m_cloud_onramp_discovery.description,
  cf_connectivity_investigation: m_connectivity_investigation.description,
  cf_crawl_failure_diagnosis: m_crawl_failure_diagnosis.description,
  cf_credential_leak_assessment: m_credential_leak_assessment.description,
  cf_credential_rotation_audit: m_credential_rotation_audit.description,
  cf_deployment_readiness_check: m_deployment_readiness_check.description,
  cf_device_posture_triage: m_device_posture_triage.description,
  cf_dex_baseline_assessment: m_dex_baseline_assessment.description,
  cf_dlp_compliance_mapping: m_dlp_compliance_mapping.description,
  cf_dlp_violation_triage: m_dlp_violation_triage.description,
  cf_dns_incident_triage: m_dns_incident_triage.description,
  cf_dns_migration_validation: m_dns_migration_validation.description,
  cf_domain_portfolio_audit: m_domain_portfolio_audit.description,
  cf_email_auth_remediation: m_email_auth_remediation.description,
  cf_email_forwarding_verification: m_email_forwarding_verification.description,
  cf_embedding_readiness_check: m_embedding_readiness_check.description,
  cf_emergency_network_triage: m_emergency_network_triage.description,
  cf_enrollment_investigation: m_enrollment_investigation.description,
  cf_extraction_method_evaluation: m_extraction_method_evaluation.description,
  cf_firewall_effectiveness_audit: m_firewall_effectiveness_audit.description,
  cf_fleet_version_compliance: m_fleet_version_compliance.description,
  cf_gateway_operations_audit: m_gateway_operations_audit.description,
  cf_gateway_rule_audit: m_gateway_rule_audit.description,
  cf_hyperdrive_performance_audit: m_hyperdrive_performance_audit.description,
  cf_identity_incident_triage: m_identity_incident_triage.description,
  cf_image_variant_audit: m_image_variant_audit.description,
  cf_incident_triage: m_incident_triage.description,
  cf_interconnect_capacity_review: m_interconnect_capacity_review.description,
  cf_livestream_readiness: m_livestream_readiness.description,
  cf_log_destination_readiness: m_log_destination_readiness.description,
  cf_meeting_compliance_package: m_meeting_compliance_package.description,
  cf_meeting_incident_triage: m_meeting_incident_triage.description,
  cf_model_catalog_explorer: m_model_catalog_explorer.description,
  cf_monetization_health_check: m_monetization_health_check.description,
  cf_network_infrastructure_assessment: m_network_infrastructure_assessment.description,
  cf_onboarding_readiness_check: m_onboarding_readiness_check.description,
  cf_org_migration_assessment: m_org_migration_assessment.description,
  cf_page_speed_baseline: m_page_speed_baseline.description,
  cf_pcap_traffic_investigation: m_pcap_traffic_investigation.description,
  cf_performance_regression_analysis: m_performance_regression_analysis.description,
  cf_phishing_takedown: m_phishing_takedown.description,
  cf_pipeline_infrastructure_survey: m_pipeline_infrastructure_survey.description,
  cf_platform_incident_triage: m_platform_incident_triage.description,
  cf_pool_topology_audit: m_pool_topology_audit.description,
  cf_prefix_onboarding_readiness: m_prefix_onboarding_readiness.description,
  cf_provider_outage_diagnosis: m_provider_outage_diagnosis.description,
  cf_rag_deployment_monitor: m_rag_deployment_monitor.description,
  cf_resource_catalog_review: m_resource_catalog_review.description,
  cf_resource_sharing_audit: m_resource_sharing_audit.description,
  cf_rfi_scoping: m_rfi_scoping.description,
  cf_search_relevance_diagnosis: m_search_relevance_diagnosis.description,
  cf_security_posture_audit: m_security_posture_audit.description,
  cf_site_onboarding_assessment: m_site_onboarding_assessment.description,
  cf_spectrum_proxy_audit: m_spectrum_proxy_audit.description,
  cf_sre_alert_investigation: m_sre_alert_investigation.description,
  cf_ssl_validation_diagnosis: m_ssl_validation_diagnosis.description,
  cf_storage_usage_analysis: m_storage_usage_analysis.description,
  cf_strategic_security_report: m_strategic_security_report.description,
  cf_tenant_hostname_readiness: m_tenant_hostname_readiness.description,
  cf_threat_triage: m_threat_triage.description,
  cf_vector_index_audit: m_vector_index_audit.description,
  cf_waf_incident_triage: m_waf_incident_triage.description,
  cf_waf_rule_investigation: m_waf_rule_investigation.description,
  cf_waiting_room_readiness: m_waiting_room_readiness.description,
  cf_web3_gateway_readiness: m_web3_gateway_readiness.description,
  cf_weekly_threat_landscape: m_weekly_threat_landscape.description,
  cf_worker_dependency_diagnosis: m_worker_dependency_diagnosis.description,
  cf_zaraz_migration_readiness: m_zaraz_migration_readiness.description,
  cf_zone_readiness_check: m_zone_readiness_check.description,
};
