// Manifest of all 34 PagerDuty ToolModules.
// Each tool's index.ts exports 'tool: ToolModule'.

import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "./adapter/client.js";

import { tool as t_agent_memory_hygiene } from "./tools/tl_agent_memory_hygiene/index.js";
import { tool as t_alert_grouping_diagnosis } from "./tools/tl_alert_grouping_diagnosis/index.js";
import { tool as t_automation_coverage_audit } from "./tools/tl_automation_coverage_audit/index.js";
import { tool as t_business_service_weekly_briefing } from "./tools/tl_business_service_weekly_briefing/index.js";
import { tool as t_custom_field_schema_check } from "./tools/tl_custom_field_schema_check/index.js";
import { tool as t_deployment_rca } from "./tools/tl_deployment_rca/index.js";
import { tool as t_escalation_policy_audit } from "./tools/tl_escalation_policy_audit/index.js";
import { tool as t_escalation_resolver } from "./tools/tl_escalation_resolver/index.js";
import { tool as t_extension_health_diagnosis } from "./tools/tl_extension_health_diagnosis/index.js";
import { tool as t_extension_setup_template } from "./tools/tl_extension_setup_template/index.js";
import { tool as t_inactive_license_hunter } from "./tools/tl_inactive_license_hunter/index.js";
import { tool as t_incident_automation_triage } from "./tools/tl_incident_automation_triage/index.js";
import { tool as t_incident_context } from "./tools/tl_incident_context/index.js";
import { tool as t_incident_health_snapshot } from "./tools/tl_incident_health_snapshot/index.js";
import { tool as t_oncall_contact_resolver } from "./tools/tl_oncall_contact_resolver/index.js";
import { tool as t_oncall_program_health_audit } from "./tools/tl_oncall_program_health_audit/index.js";
import { tool as t_orchestration_pipeline_inspector } from "./tools/tl_orchestration_pipeline_inspector/index.js";
import { tool as t_performance_report } from "./tools/tl_performance_report/index.js";
import { tool as t_related_incident_audit } from "./tools/tl_related_incident_audit/index.js";
import { tool as t_required_field_audit } from "./tools/tl_required_field_audit/index.js";
import { tool as t_rotation_setup_validator } from "./tools/tl_rotation_setup_validator/index.js";
import { tool as t_ruleset_migration_planner } from "./tools/tl_ruleset_migration_planner/index.js";
import { tool as t_schema_health_check } from "./tools/tl_schema_health_check/index.js";
import { tool as t_service_onboarding_readiness } from "./tools/tl_service_onboarding_readiness/index.js";
import { tool as t_service_topology_snapshot } from "./tools/tl_service_topology_snapshot/index.js";
import { tool as t_session_policy_evidence } from "./tools/tl_session_policy_evidence/index.js";
import { tool as t_standards_compliance_report } from "./tools/tl_standards_compliance_report/index.js";
import { tool as t_status_post_ready } from "./tools/tl_status_post_ready/index.js";
import { tool as t_team_provisioning_readiness } from "./tools/tl_team_provisioning_readiness/index.js";
import { tool as t_team_roster_sync_check } from "./tools/tl_team_roster_sync_check/index.js";
import { tool as t_user_offboarding_audit } from "./tools/tl_user_offboarding_audit/index.js";
import { tool as t_webhook_team_scope } from "./tools/tl_webhook_team_scope/index.js";
import { tool as t_workflow_finder } from "./tools/tl_workflow_finder/index.js";
import { tool as t_workflow_integration_setup } from "./tools/tl_workflow_integration_setup/index.js";

export const tools: ToolModule<unknown, PagerDutyClient>[] = [
  t_agent_memory_hygiene,
  t_alert_grouping_diagnosis,
  t_automation_coverage_audit,
  t_business_service_weekly_briefing,
  t_custom_field_schema_check,
  t_deployment_rca,
  t_escalation_policy_audit,
  t_escalation_resolver,
  t_extension_health_diagnosis,
  t_extension_setup_template,
  t_inactive_license_hunter,
  t_incident_automation_triage,
  t_incident_context,
  t_incident_health_snapshot,
  t_oncall_contact_resolver,
  t_oncall_program_health_audit,
  t_orchestration_pipeline_inspector,
  t_performance_report,
  t_related_incident_audit,
  t_required_field_audit,
  t_rotation_setup_validator,
  t_ruleset_migration_planner,
  t_schema_health_check,
  t_service_onboarding_readiness,
  t_service_topology_snapshot,
  t_session_policy_evidence,
  t_standards_compliance_report,
  t_status_post_ready,
  t_team_provisioning_readiness,
  t_team_roster_sync_check,
  t_user_offboarding_audit,
  t_webhook_team_scope,
  t_workflow_finder,
  t_workflow_integration_setup,
];

export const toolByName: Record<string, ToolModule<unknown, PagerDutyClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
