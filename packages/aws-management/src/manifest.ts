import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "./adapter/client.js";

import { tool as t_changeset_review } from "./tools/tl_changeset_review/index.js";
import { tool as t_service_catalog_portfolio } from "./tools/tl_service_catalog_portfolio/index.js";
import { tool as t_stack_drift_detection } from "./tools/tl_stack_drift_detection/index.js";
import { tool as t_stack_failure_triage } from "./tools/tl_stack_failure_triage/index.js";
import { tool as t_stack_inventory } from "./tools/tl_stack_inventory/index.js";
import { tool as t_stack_resource_audit } from "./tools/tl_stack_resource_audit/index.js";
import { tool as t_trusted_advisor_checks } from "./tools/tl_trusted_advisor_checks/index.js";
import { tool as t_trusted_advisor_recommendations } from "./tools/tl_trusted_advisor_recommendations/index.js";

export const tools: ToolModule<unknown, AwsManagementProvider>[] = [
  t_changeset_review,
  t_service_catalog_portfolio,
  t_stack_drift_detection,
  t_stack_failure_triage,
  t_stack_inventory,
  t_stack_resource_audit,
  t_trusted_advisor_checks,
  t_trusted_advisor_recommendations,
];

export const toolByName: Record<string, ToolModule<unknown, AwsManagementProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
