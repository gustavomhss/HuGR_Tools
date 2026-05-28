import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "./adapter/client.js";

import { tool as t_asg_launch_config_audit } from "./tools/tl_asg_launch_config_audit/index.js";
import { tool as t_autoscaling_capacity_review } from "./tools/tl_autoscaling_capacity_review/index.js";
import { tool as t_build_environment_audit } from "./tools/tl_build_environment_audit/index.js";
import { tool as t_build_failure_triage } from "./tools/tl_build_failure_triage/index.js";
import { tool as t_build_project_inventory } from "./tools/tl_build_project_inventory/index.js";
import { tool as t_container_image_scan } from "./tools/tl_container_image_scan/index.js";
import { tool as t_deployment_readiness } from "./tools/tl_deployment_readiness/index.js";
import { tool as t_distributed_trace_analysis } from "./tools/tl_distributed_trace_analysis/index.js";
import { tool as t_ecr_lifecycle_audit } from "./tools/tl_ecr_lifecycle_audit/index.js";
import { tool as t_ecr_repository_overview } from "./tools/tl_ecr_repository_overview/index.js";
import { tool as t_pipeline_execution_history } from "./tools/tl_pipeline_execution_history/index.js";
import { tool as t_pipeline_health_dashboard } from "./tools/tl_pipeline_health_dashboard/index.js";
import { tool as t_pipeline_stage_analysis } from "./tools/tl_pipeline_stage_analysis/index.js";
import { tool as t_scaling_policy_analyzer } from "./tools/tl_scaling_policy_analyzer/index.js";
import { tool as t_ssm_fleet_compliance } from "./tools/tl_ssm_fleet_compliance/index.js";
import { tool as t_ssm_maintenance_windows } from "./tools/tl_ssm_maintenance_windows/index.js";
import { tool as t_ssm_parameter_explorer } from "./tools/tl_ssm_parameter_explorer/index.js";
import { tool as t_xray_insight_summary } from "./tools/tl_xray_insight_summary/index.js";

export const tools: ToolModule<unknown, AwsDevopsProvider>[] = [
  t_asg_launch_config_audit,
  t_autoscaling_capacity_review,
  t_build_environment_audit,
  t_build_failure_triage,
  t_build_project_inventory,
  t_container_image_scan,
  t_deployment_readiness,
  t_distributed_trace_analysis,
  t_ecr_lifecycle_audit,
  t_ecr_repository_overview,
  t_pipeline_execution_history,
  t_pipeline_health_dashboard,
  t_pipeline_stage_analysis,
  t_scaling_policy_analyzer,
  t_ssm_fleet_compliance,
  t_ssm_maintenance_windows,
  t_ssm_parameter_explorer,
  t_xray_insight_summary,
];

export const toolByName: Record<string, ToolModule<unknown, AwsDevopsProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
