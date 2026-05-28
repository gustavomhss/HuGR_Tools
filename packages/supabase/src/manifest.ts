// Manifest of all 35 Supabase ToolModules.
// Each tool's index.ts exports 'tool: ToolModule<unknown, SupabaseProvider>'.

import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "./adapter/client.js";

import { tool as t_access_posture_snapshot } from "./tools/tl_access_posture_snapshot/index.js";
import { tool as t_advisor_brief } from "./tools/tl_advisor_brief/index.js";
import { tool as t_api_key_inspector } from "./tools/tl_api_key_inspector/index.js";
import { tool as t_async_run_tracker } from "./tools/tl_async_run_tracker/index.js";
import { tool as t_auth_compliance_sweep } from "./tools/tl_auth_compliance_sweep/index.js";
import { tool as t_auth_config_drift_check } from "./tools/tl_auth_config_drift_check/index.js";
import { tool as t_connection_pool_diagnostics } from "./tools/tl_connection_pool_diagnostics/index.js";
import { tool as t_edge_deploy_readiness } from "./tools/tl_edge_deploy_readiness/index.js";
import { tool as t_fleet_cost_audit } from "./tools/tl_fleet_cost_audit/index.js";
import { tool as t_fleet_db_audit } from "./tools/tl_fleet_db_audit/index.js";
import { tool as t_incident_triage } from "./tools/tl_incident_triage/index.js";
import { tool as t_jit_access_lifecycle } from "./tools/tl_jit_access_lifecycle/index.js";
import { tool as t_jit_access_review } from "./tools/tl_jit_access_review/index.js";
import { tool as t_jwt_rotation_scope } from "./tools/tl_jwt_rotation_scope/index.js";
import { tool as t_jwt_signing_key_audit } from "./tools/tl_jwt_signing_key_audit/index.js";
import { tool as t_network_threat_view } from "./tools/tl_network_threat_view/index.js";
import { tool as t_oauth_chain_investigation } from "./tools/tl_oauth_chain_investigation/index.js";
import { tool as t_oauth_provider_setup } from "./tools/tl_oauth_provider_setup/index.js";
import { tool as t_oidc_provider_migration } from "./tools/tl_oidc_provider_migration/index.js";
import { tool as t_pgsodium_encryption_audit } from "./tools/tl_pgsodium_encryption_audit/index.js";
import { tool as t_pitr_restore_readiness } from "./tools/tl_pitr_restore_readiness/index.js";
import { tool as t_project_endpoint_routing } from "./tools/tl_project_endpoint_routing/index.js";
import { tool as t_project_readiness_check } from "./tools/tl_project_readiness_check/index.js";
import { tool as t_replica_scale_readiness } from "./tools/tl_replica_scale_readiness/index.js";
import { tool as t_schema_deploy_gate } from "./tools/tl_schema_deploy_gate/index.js";
import { tool as t_secret_inventory } from "./tools/tl_secret_inventory/index.js";
import { tool as t_service_config_read } from "./tools/tl_service_config_read/index.js";
import { tool as t_session_compromise_assessment } from "./tools/tl_session_compromise_assessment/index.js";
import { tool as t_ssl_policy_check } from "./tools/tl_ssl_policy_check/index.js";
import { tool as t_sso_provider_status } from "./tools/tl_sso_provider_status/index.js";
import { tool as t_storage_compliance_snapshot } from "./tools/tl_storage_compliance_snapshot/index.js";
import { tool as t_tpa_decommission_safety_check } from "./tools/tl_tpa_decommission_safety_check/index.js";
import { tool as t_tpa_setup_verification } from "./tools/tl_tpa_setup_verification/index.js";
import { tool as t_user_mfa_profile } from "./tools/tl_user_mfa_profile/index.js";
import { tool as t_user_profile_lookup } from "./tools/tl_user_profile_lookup/index.js";

export const tools: ToolModule<unknown, SupabaseProvider>[] = [
  t_access_posture_snapshot,
  t_advisor_brief,
  t_api_key_inspector,
  t_async_run_tracker,
  t_auth_compliance_sweep,
  t_auth_config_drift_check,
  t_connection_pool_diagnostics,
  t_edge_deploy_readiness,
  t_fleet_cost_audit,
  t_fleet_db_audit,
  t_incident_triage,
  t_jit_access_lifecycle,
  t_jit_access_review,
  t_jwt_rotation_scope,
  t_jwt_signing_key_audit,
  t_network_threat_view,
  t_oauth_chain_investigation,
  t_oauth_provider_setup,
  t_oidc_provider_migration,
  t_pgsodium_encryption_audit,
  t_pitr_restore_readiness,
  t_project_endpoint_routing,
  t_project_readiness_check,
  t_replica_scale_readiness,
  t_schema_deploy_gate,
  t_secret_inventory,
  t_service_config_read,
  t_session_compromise_assessment,
  t_ssl_policy_check,
  t_sso_provider_status,
  t_storage_compliance_snapshot,
  t_tpa_decommission_safety_check,
  t_tpa_setup_verification,
  t_user_mfa_profile,
  t_user_profile_lookup,
];

export const toolByName: Record<string, ToolModule<unknown, SupabaseProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
