import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "./adapter/client.js";

import { tool as t_account_compliance_check } from "./tools/tl_account_compliance_check/index.js";
import { tool as t_account_structure_overview } from "./tools/tl_account_structure_overview/index.js";
import { tool as t_cost_anomaly_detection } from "./tools/tl_cost_anomaly_detection/index.js";
import { tool as t_cost_forecast } from "./tools/tl_cost_forecast/index.js";
import { tool as t_monthly_cost_breakdown } from "./tools/tl_monthly_cost_breakdown/index.js";
import { tool as t_ou_hierarchy_map } from "./tools/tl_ou_hierarchy_map/index.js";
import { tool as t_reserved_instance_utilization } from "./tools/tl_reserved_instance_utilization/index.js";
import { tool as t_savings_plan_coverage } from "./tools/tl_savings_plan_coverage/index.js";
import { tool as t_scp_policy_audit } from "./tools/tl_scp_policy_audit/index.js";
import { tool as t_service_cost_trend } from "./tools/tl_service_cost_trend/index.js";
import { tool as t_tag_cost_allocation } from "./tools/tl_tag_cost_allocation/index.js";

export const tools: ToolModule<unknown, AwsCostProvider>[] = [
  t_account_compliance_check,
  t_account_structure_overview,
  t_cost_anomaly_detection,
  t_cost_forecast,
  t_monthly_cost_breakdown,
  t_ou_hierarchy_map,
  t_reserved_instance_utilization,
  t_savings_plan_coverage,
  t_scp_policy_audit,
  t_service_cost_trend,
  t_tag_cost_allocation,
];

export const toolByName: Record<string, ToolModule<unknown, AwsCostProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
