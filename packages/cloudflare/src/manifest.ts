// Manifest of all 84 cloudflare ToolModules.
// Auto-generated structure: each tool's index.ts exports 'tool: ToolModule'.
// Domain subsets live in src/servers/<domain>.ts.

import type { ToolModule } from "@hugr/kernel/tool";
import type { CloudflareClient } from "./adapter/client";

import { tool as t_abuse_case_investigation } from "./tools/tl_abuse_case_investigation/index.js";
import { tool as t_access_architecture_landscape } from "./tools/tl_access_architecture_landscape/index.js";
import { tool as t_account_security_investigation } from "./tools/tl_account_security_investigation/index.js";
import { tool as t_address_map_audit } from "./tools/tl_address_map_audit/index.js";
import { tool as t_ai_governance_audit } from "./tools/tl_ai_governance_audit/index.js";
import { tool as t_alert_policy_audit } from "./tools/tl_alert_policy_audit/index.js";
import { tool as t_api_endpoint_governance } from "./tools/tl_api_endpoint_governance/index.js";
import { tool as t_batch_intelligence_enrichment } from "./tools/tl_batch_intelligence_enrichment/index.js";
import { tool as t_bgp_anomaly_investigation } from "./tools/tl_bgp_anomaly_investigation/index.js";
import { tool as t_billing_cost_analysis } from "./tools/tl_billing_cost_analysis/index.js";
import { tool as t_bot_defense_tuning } from "./tools/tl_bot_defense_tuning/index.js";
import { tool as t_broadcast_diagnosis } from "./tools/tl_broadcast_diagnosis/index.js";
import { tool as t_build_pipeline_investigation } from "./tools/tl_build_pipeline_investigation/index.js";
import { tool as t_campaign_ioc_investigation } from "./tools/tl_campaign_ioc_investigation/index.js";
import { tool as t_client_side_threat_analysis } from "./tools/tl_client_side_threat_analysis/index.js";
import { tool as t_cloud_onramp_discovery } from "./tools/tl_cloud_onramp_discovery/index.js";
import { tool as t_connectivity_investigation } from "./tools/tl_connectivity_investigation/index.js";
import { tool as t_crawl_failure_diagnosis } from "./tools/tl_crawl_failure_diagnosis/index.js";
import { tool as t_credential_leak_assessment } from "./tools/tl_credential_leak_assessment/index.js";
import { tool as t_credential_rotation_audit } from "./tools/tl_credential_rotation_audit/index.js";
import { tool as t_deployment_readiness_check } from "./tools/tl_deployment_readiness_check/index.js";
import { tool as t_device_posture_triage } from "./tools/tl_device_posture_triage/index.js";
import { tool as t_dex_baseline_assessment } from "./tools/tl_dex_baseline_assessment/index.js";
import { tool as t_dlp_compliance_mapping } from "./tools/tl_dlp_compliance_mapping/index.js";
import { tool as t_dlp_violation_triage } from "./tools/tl_dlp_violation_triage/index.js";
import { tool as t_dns_incident_triage } from "./tools/tl_dns_incident_triage/index.js";
import { tool as t_dns_migration_validation } from "./tools/tl_dns_migration_validation/index.js";
import { tool as t_domain_portfolio_audit } from "./tools/tl_domain_portfolio_audit/index.js";
import { tool as t_email_auth_remediation } from "./tools/tl_email_auth_remediation/index.js";
import { tool as t_email_forwarding_verification } from "./tools/tl_email_forwarding_verification/index.js";
import { tool as t_embedding_readiness_check } from "./tools/tl_embedding_readiness_check/index.js";
import { tool as t_emergency_network_triage } from "./tools/tl_emergency_network_triage/index.js";
import { tool as t_enrollment_investigation } from "./tools/tl_enrollment_investigation/index.js";
import { tool as t_extraction_method_evaluation } from "./tools/tl_extraction_method_evaluation/index.js";
import { tool as t_firewall_effectiveness_audit } from "./tools/tl_firewall_effectiveness_audit/index.js";
import { tool as t_fleet_version_compliance } from "./tools/tl_fleet_version_compliance/index.js";
import { tool as t_gateway_operations_audit } from "./tools/tl_gateway_operations_audit/index.js";
import { tool as t_gateway_rule_audit } from "./tools/tl_gateway_rule_audit/index.js";
import { tool as t_hyperdrive_performance_audit } from "./tools/tl_hyperdrive_performance_audit/index.js";
import { tool as t_identity_incident_triage } from "./tools/tl_identity_incident_triage/index.js";
import { tool as t_image_variant_audit } from "./tools/tl_image_variant_audit/index.js";
import { tool as t_incident_triage } from "./tools/tl_incident_triage/index.js";
import { tool as t_interconnect_capacity_review } from "./tools/tl_interconnect_capacity_review/index.js";
import { tool as t_livestream_readiness } from "./tools/tl_livestream_readiness/index.js";
import { tool as t_log_destination_readiness } from "./tools/tl_log_destination_readiness/index.js";
import { tool as t_meeting_compliance_package } from "./tools/tl_meeting_compliance_package/index.js";
import { tool as t_meeting_incident_triage } from "./tools/tl_meeting_incident_triage/index.js";
import { tool as t_model_catalog_explorer } from "./tools/tl_model_catalog_explorer/index.js";
import { tool as t_monetization_health_check } from "./tools/tl_monetization_health_check/index.js";
import { tool as t_network_infrastructure_assessment } from "./tools/tl_network_infrastructure_assessment/index.js";
import { tool as t_onboarding_readiness_check } from "./tools/tl_onboarding_readiness_check/index.js";
import { tool as t_org_migration_assessment } from "./tools/tl_org_migration_assessment/index.js";
import { tool as t_page_speed_baseline } from "./tools/tl_page_speed_baseline/index.js";
import { tool as t_pcap_traffic_investigation } from "./tools/tl_pcap_traffic_investigation/index.js";
import { tool as t_performance_regression_analysis } from "./tools/tl_performance_regression_analysis/index.js";
import { tool as t_phishing_takedown } from "./tools/tl_phishing_takedown/index.js";
import { tool as t_pipeline_infrastructure_survey } from "./tools/tl_pipeline_infrastructure_survey/index.js";
import { tool as t_platform_incident_triage } from "./tools/tl_platform_incident_triage/index.js";
import { tool as t_pool_topology_audit } from "./tools/tl_pool_topology_audit/index.js";
import { tool as t_prefix_onboarding_readiness } from "./tools/tl_prefix_onboarding_readiness/index.js";
import { tool as t_provider_outage_diagnosis } from "./tools/tl_provider_outage_diagnosis/index.js";
import { tool as t_rag_deployment_monitor } from "./tools/tl_rag_deployment_monitor/index.js";
import { tool as t_resource_catalog_review } from "./tools/tl_resource_catalog_review/index.js";
import { tool as t_resource_sharing_audit } from "./tools/tl_resource_sharing_audit/index.js";
import { tool as t_rfi_scoping } from "./tools/tl_rfi_scoping/index.js";
import { tool as t_search_relevance_diagnosis } from "./tools/tl_search_relevance_diagnosis/index.js";
import { tool as t_security_posture_audit } from "./tools/tl_security_posture_audit/index.js";
import { tool as t_site_onboarding_assessment } from "./tools/tl_site_onboarding_assessment/index.js";
import { tool as t_spectrum_proxy_audit } from "./tools/tl_spectrum_proxy_audit/index.js";
import { tool as t_sre_alert_investigation } from "./tools/tl_sre_alert_investigation/index.js";
import { tool as t_ssl_validation_diagnosis } from "./tools/tl_ssl_validation_diagnosis/index.js";
import { tool as t_storage_usage_analysis } from "./tools/tl_storage_usage_analysis/index.js";
import { tool as t_strategic_security_report } from "./tools/tl_strategic_security_report/index.js";
import { tool as t_tenant_hostname_readiness } from "./tools/tl_tenant_hostname_readiness/index.js";
import { tool as t_threat_triage } from "./tools/tl_threat_triage/index.js";
import { tool as t_vector_index_audit } from "./tools/tl_vector_index_audit/index.js";
import { tool as t_waf_incident_triage } from "./tools/tl_waf_incident_triage/index.js";
import { tool as t_waf_rule_investigation } from "./tools/tl_waf_rule_investigation/index.js";
import { tool as t_waiting_room_readiness } from "./tools/tl_waiting_room_readiness/index.js";
import { tool as t_web3_gateway_readiness } from "./tools/tl_web3_gateway_readiness/index.js";
import { tool as t_weekly_threat_landscape } from "./tools/tl_weekly_threat_landscape/index.js";
import { tool as t_worker_dependency_diagnosis } from "./tools/tl_worker_dependency_diagnosis/index.js";
import { tool as t_zaraz_migration_readiness } from "./tools/tl_zaraz_migration_readiness/index.js";
import { tool as t_zone_readiness_check } from "./tools/tl_zone_readiness_check/index.js";

export const tools: ToolModule<unknown, CloudflareClient>[] = [
  t_abuse_case_investigation,
  t_access_architecture_landscape,
  t_account_security_investigation,
  t_address_map_audit,
  t_ai_governance_audit,
  t_alert_policy_audit,
  t_api_endpoint_governance,
  t_batch_intelligence_enrichment,
  t_bgp_anomaly_investigation,
  t_billing_cost_analysis,
  t_bot_defense_tuning,
  t_broadcast_diagnosis,
  t_build_pipeline_investigation,
  t_campaign_ioc_investigation,
  t_client_side_threat_analysis,
  t_cloud_onramp_discovery,
  t_connectivity_investigation,
  t_crawl_failure_diagnosis,
  t_credential_leak_assessment,
  t_credential_rotation_audit,
  t_deployment_readiness_check,
  t_device_posture_triage,
  t_dex_baseline_assessment,
  t_dlp_compliance_mapping,
  t_dlp_violation_triage,
  t_dns_incident_triage,
  t_dns_migration_validation,
  t_domain_portfolio_audit,
  t_email_auth_remediation,
  t_email_forwarding_verification,
  t_embedding_readiness_check,
  t_emergency_network_triage,
  t_enrollment_investigation,
  t_extraction_method_evaluation,
  t_firewall_effectiveness_audit,
  t_fleet_version_compliance,
  t_gateway_operations_audit,
  t_gateway_rule_audit,
  t_hyperdrive_performance_audit,
  t_identity_incident_triage,
  t_image_variant_audit,
  t_incident_triage,
  t_interconnect_capacity_review,
  t_livestream_readiness,
  t_log_destination_readiness,
  t_meeting_compliance_package,
  t_meeting_incident_triage,
  t_model_catalog_explorer,
  t_monetization_health_check,
  t_network_infrastructure_assessment,
  t_onboarding_readiness_check,
  t_org_migration_assessment,
  t_page_speed_baseline,
  t_pcap_traffic_investigation,
  t_performance_regression_analysis,
  t_phishing_takedown,
  t_pipeline_infrastructure_survey,
  t_platform_incident_triage,
  t_pool_topology_audit,
  t_prefix_onboarding_readiness,
  t_provider_outage_diagnosis,
  t_rag_deployment_monitor,
  t_resource_catalog_review,
  t_resource_sharing_audit,
  t_rfi_scoping,
  t_search_relevance_diagnosis,
  t_security_posture_audit,
  t_site_onboarding_assessment,
  t_spectrum_proxy_audit,
  t_sre_alert_investigation,
  t_ssl_validation_diagnosis,
  t_storage_usage_analysis,
  t_strategic_security_report,
  t_tenant_hostname_readiness,
  t_threat_triage,
  t_vector_index_audit,
  t_waf_incident_triage,
  t_waf_rule_investigation,
  t_waiting_room_readiness,
  t_web3_gateway_readiness,
  t_weekly_threat_landscape,
  t_worker_dependency_diagnosis,
  t_zaraz_migration_readiness,
  t_zone_readiness_check,
];

export const toolByName: Record<string, ToolModule<unknown, CloudflareClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
