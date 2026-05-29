import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchProvider } from "./adapter/client.js";

import { tool as t_batch_capacity_review } from "./tools/tl_batch_capacity_review/index.js";
import { tool as t_compute_environment_status } from "./tools/tl_compute_environment_status/index.js";
import { tool as t_failed_job_triage } from "./tools/tl_failed_job_triage/index.js";
import { tool as t_job_definition_inventory } from "./tools/tl_job_definition_inventory/index.js";
import { tool as t_job_queue_health } from "./tools/tl_job_queue_health/index.js";
import { tool as t_scheduling_policy_audit } from "./tools/tl_scheduling_policy_audit/index.js";

export const tools: ToolModule<unknown, BatchProvider>[] = [
  t_batch_capacity_review,
  t_compute_environment_status,
  t_failed_job_triage,
  t_job_definition_inventory,
  t_job_queue_health,
  t_scheduling_policy_audit,
];

export const toolByName: Record<string, ToolModule<unknown, BatchProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
