import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "./adapter/client.js";

import { tool as t_account_limits_check } from "./tools/tl_account_limits_check/index.js";
import { tool as t_alias_traffic_analyzer } from "./tools/tl_alias_traffic_analyzer/index.js";
import { tool as t_async_invocation_config } from "./tools/tl_async_invocation_config/index.js";
import { tool as t_code_signing_compliance } from "./tools/tl_code_signing_compliance/index.js";
import { tool as t_concurrency_capacity_planner } from "./tools/tl_concurrency_capacity_planner/index.js";
import { tool as t_event_source_triage } from "./tools/tl_event_source_triage/index.js";
import { tool as t_function_config_inspector } from "./tools/tl_function_config_inspector/index.js";
import { tool as t_function_health_snapshot } from "./tools/tl_function_health_snapshot/index.js";
import { tool as t_function_list_overview } from "./tools/tl_function_list_overview/index.js";
import { tool as t_function_policy_analyzer } from "./tools/tl_function_policy_analyzer/index.js";
import { tool as t_function_url_exposure } from "./tools/tl_function_url_exposure/index.js";
import { tool as t_lambda_cold_start_diagnosis } from "./tools/tl_lambda_cold_start_diagnosis/index.js";
import { tool as t_lambda_security_posture } from "./tools/tl_lambda_security_posture/index.js";
import { tool as t_layer_dependency_audit } from "./tools/tl_layer_dependency_audit/index.js";
import { tool as t_layer_version_inventory } from "./tools/tl_layer_version_inventory/index.js";

export const tools: ToolModule<unknown, LambdaProvider>[] = [
  t_account_limits_check,
  t_alias_traffic_analyzer,
  t_async_invocation_config,
  t_code_signing_compliance,
  t_concurrency_capacity_planner,
  t_event_source_triage,
  t_function_config_inspector,
  t_function_health_snapshot,
  t_function_list_overview,
  t_function_policy_analyzer,
  t_function_url_exposure,
  t_lambda_cold_start_diagnosis,
  t_lambda_security_posture,
  t_layer_dependency_audit,
  t_layer_version_inventory,
];

export const toolByName: Record<string, ToolModule<unknown, LambdaProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
