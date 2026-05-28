// Manifest of all 27 sentry ToolModules.
// Each tool's index.ts exports 'tool: ToolModule'.

import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "./adapter/client.js";

import { tool as t_alert_noise_audit } from "./tools/tl_alert_noise_audit/index.js";
import { tool as t_autofix_status_check } from "./tools/tl_autofix_status_check/index.js";
import { tool as t_cron_checkin_diagnosis } from "./tools/tl_cron_checkin_diagnosis/index.js";
import { tool as t_dashboard_template_audit } from "./tools/tl_dashboard_template_audit/index.js";
import { tool as t_deploy_regression_report } from "./tools/tl_deploy_regression_report/index.js";
import { tool as t_detector_health_check } from "./tools/tl_detector_health_check/index.js";
import { tool as t_discover_query_validator } from "./tools/tl_discover_query_validator/index.js";
import { tool as t_error_backlog_overview } from "./tools/tl_error_backlog_overview/index.js";
import { tool as t_external_link_governance } from "./tools/tl_external_link_governance/index.js";
import { tool as t_identity_attribution_audit } from "./tools/tl_identity_attribution_audit/index.js";
import { tool as t_incident_triage } from "./tools/tl_incident_triage/index.js";
import { tool as t_integration_health_inspector } from "./tools/tl_integration_health_inspector/index.js";
import { tool as t_issue_triage_and_forensics } from "./tools/tl_issue_triage_and_forensics/index.js";
import { tool as t_latency_spike_investigation } from "./tools/tl_latency_spike_investigation/index.js";
import { tool as t_member_access_profile } from "./tools/tl_member_access_profile/index.js";
import { tool as t_member_team_readiness } from "./tools/tl_member_team_readiness/index.js";
import { tool as t_monitor_env_coverage } from "./tools/tl_monitor_env_coverage/index.js";
import { tool as t_postmortem_builder } from "./tools/tl_postmortem_builder/index.js";
import { tool as t_pre_deploy_baseline_snapshot } from "./tools/tl_pre_deploy_baseline_snapshot/index.js";
import { tool as t_prevent_security_context } from "./tools/tl_prevent_security_context/index.js";
import { tool as t_prevent_weekly_audit } from "./tools/tl_prevent_weekly_audit/index.js";
import { tool as t_project_dsn_audit } from "./tools/tl_project_dsn_audit/index.js";
import { tool as t_release_regression_analysis } from "./tools/tl_release_regression_analysis/index.js";
import { tool as t_replay_evidence_harvest } from "./tools/tl_replay_evidence_harvest/index.js";
import { tool as t_scim_provisioning_health } from "./tools/tl_scim_provisioning_health/index.js";
import { tool as t_team_environment_hygiene } from "./tools/tl_team_environment_hygiene/index.js";
import { tool as t_team_migration_verifier } from "./tools/tl_team_migration_verifier/index.js";

export const tools: ToolModule<unknown, SentryClient>[] = [
  t_alert_noise_audit,
  t_autofix_status_check,
  t_cron_checkin_diagnosis,
  t_dashboard_template_audit,
  t_deploy_regression_report,
  t_detector_health_check,
  t_discover_query_validator,
  t_error_backlog_overview,
  t_external_link_governance,
  t_identity_attribution_audit,
  t_incident_triage,
  t_integration_health_inspector,
  t_issue_triage_and_forensics,
  t_latency_spike_investigation,
  t_member_access_profile,
  t_member_team_readiness,
  t_monitor_env_coverage,
  t_postmortem_builder,
  t_pre_deploy_baseline_snapshot,
  t_prevent_security_context,
  t_prevent_weekly_audit,
  t_project_dsn_audit,
  t_release_regression_analysis,
  t_replay_evidence_harvest,
  t_scim_provisioning_health,
  t_team_environment_hygiene,
  t_team_migration_verifier,
];

export const toolByName: Record<string, ToolModule<unknown, SentryClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
