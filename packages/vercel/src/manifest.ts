// Manifest of all 40 Vercel ToolModules.
// Each tool's index.ts exports 'tool: ToolModule'.

import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "./adapter/client.js";

import { tool as t_access_group_restructure_audit } from "./tools/tl_access_group_restructure_audit/index.js";
import { tool as t_access_permissions_audit } from "./tools/tl_access_permissions_audit/index.js";
import { tool as t_artifact_storage_audit } from "./tools/tl_artifact_storage_audit/index.js";
import { tool as t_billing_analysis } from "./tools/tl_billing_analysis/index.js";
import { tool as t_billing_period_readiness } from "./tools/tl_billing_period_readiness/index.js";
import { tool as t_broken_env_recovery_check } from "./tools/tl_broken_env_recovery_check/index.js";
import { tool as t_build_cache_health } from "./tools/tl_build_cache_health/index.js";
import { tool as t_canary_health_snapshot } from "./tools/tl_canary_health_snapshot/index.js";
import { tool as t_canary_rollback_context } from "./tools/tl_canary_rollback_context/index.js";
import { tool as t_check_config_audit } from "./tools/tl_check_config_audit/index.js";
import { tool as t_check_gated_promotion } from "./tools/tl_check_gated_promotion/index.js";
import { tool as t_connect_network_audit } from "./tools/tl_connect_network_audit/index.js";
import { tool as t_connect_network_provisioning_check } from "./tools/tl_connect_network_provisioning_check/index.js";
import { tool as t_deployment_action_debugger } from "./tools/tl_deployment_action_debugger/index.js";
import { tool as t_deployment_failure_triage } from "./tools/tl_deployment_failure_triage/index.js";
import { tool as t_domain_registrar_ops } from "./tools/tl_domain_registrar_ops/index.js";
import { tool as t_drain_pipeline_audit } from "./tools/tl_drain_pipeline_audit/index.js";
import { tool as t_edge_config_investigation } from "./tools/tl_edge_config_investigation/index.js";
import { tool as t_feature_flag_deployment_state } from "./tools/tl_feature_flag_deployment_state/index.js";
import { tool as t_firewall_bypass_audit } from "./tools/tl_firewall_bypass_audit/index.js";
import { tool as t_firewall_incident_state } from "./tools/tl_firewall_incident_state/index.js";
import { tool as t_flag_stale_audit } from "./tools/tl_flag_stale_audit/index.js";
import { tool as t_installation_provision_check } from "./tools/tl_installation_provision_check/index.js";
import { tool as t_integration_access_inventory } from "./tools/tl_integration_access_inventory/index.js";
import { tool as t_log_drain_config_preflight } from "./tools/tl_log_drain_config_preflight/index.js";
import { tool as t_log_drain_health_check } from "./tools/tl_log_drain_health_check/index.js";
import { tool as t_member_access_lifecycle } from "./tools/tl_member_access_lifecycle/index.js";
import { tool as t_preview_alias_status } from "./tools/tl_preview_alias_status/index.js";
import { tool as t_project_bootstrap_verify } from "./tools/tl_project_bootstrap_verify/index.js";
import { tool as t_redirect_collection_audit } from "./tools/tl_redirect_collection_audit/index.js";
import { tool as t_redirect_deployment_verify } from "./tools/tl_redirect_deployment_verify/index.js";
import { tool as t_route_config_inspector } from "./tools/tl_route_config_inspector/index.js";
import { tool as t_route_exposure_audit } from "./tools/tl_route_exposure_audit/index.js";
import { tool as t_sandbox_governance_reporter } from "./tools/tl_sandbox_governance_reporter/index.js";
import { tool as t_sandbox_incident_inspector } from "./tools/tl_sandbox_incident_inspector/index.js";
import { tool as t_snapshot_restore_validator } from "./tools/tl_snapshot_restore_validator/index.js";
import { tool as t_ssl_cert_health } from "./tools/tl_ssl_cert_health/index.js";
import { tool as t_sso_lockout_diagnosis } from "./tools/tl_sso_lockout_diagnosis/index.js";
import { tool as t_vendor_offboard_precheck } from "./tools/tl_vendor_offboard_precheck/index.js";
import { tool as t_webhook_registration_check } from "./tools/tl_webhook_registration_check/index.js";

export const tools: ToolModule<unknown, VercelClient>[] = [
  t_access_group_restructure_audit,
  t_access_permissions_audit,
  t_artifact_storage_audit,
  t_billing_analysis,
  t_billing_period_readiness,
  t_broken_env_recovery_check,
  t_build_cache_health,
  t_canary_health_snapshot,
  t_canary_rollback_context,
  t_check_config_audit,
  t_check_gated_promotion,
  t_connect_network_audit,
  t_connect_network_provisioning_check,
  t_deployment_action_debugger,
  t_deployment_failure_triage,
  t_domain_registrar_ops,
  t_drain_pipeline_audit,
  t_edge_config_investigation,
  t_feature_flag_deployment_state,
  t_firewall_bypass_audit,
  t_firewall_incident_state,
  t_flag_stale_audit,
  t_installation_provision_check,
  t_integration_access_inventory,
  t_log_drain_config_preflight,
  t_log_drain_health_check,
  t_member_access_lifecycle,
  t_preview_alias_status,
  t_project_bootstrap_verify,
  t_redirect_collection_audit,
  t_redirect_deployment_verify,
  t_route_config_inspector,
  t_route_exposure_audit,
  t_sandbox_governance_reporter,
  t_sandbox_incident_inspector,
  t_snapshot_restore_validator,
  t_ssl_cert_health,
  t_sso_lockout_diagnosis,
  t_vendor_offboard_precheck,
  t_webhook_registration_check,
];

export const toolByName: Record<string, ToolModule<unknown, VercelClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
