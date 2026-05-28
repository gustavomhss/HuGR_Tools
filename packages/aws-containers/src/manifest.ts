import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "./adapter/client.js";

import { tool as t_ecs_capacity_audit } from "./tools/tl_ecs_capacity_audit/index.js";
import { tool as t_ecs_cluster_overview } from "./tools/tl_ecs_cluster_overview/index.js";
import { tool as t_ecs_service_health } from "./tools/tl_ecs_service_health/index.js";
import { tool as t_ecs_task_definition_inventory } from "./tools/tl_ecs_task_definition_inventory/index.js";
import { tool as t_ecs_task_failure_triage } from "./tools/tl_ecs_task_failure_triage/index.js";
import { tool as t_eks_addon_inventory } from "./tools/tl_eks_addon_inventory/index.js";
import { tool as t_eks_cluster_status } from "./tools/tl_eks_cluster_status/index.js";
import { tool as t_eks_fargate_profiles } from "./tools/tl_eks_fargate_profiles/index.js";
import { tool as t_eks_nodegroup_health } from "./tools/tl_eks_nodegroup_health/index.js";

export const tools: ToolModule<unknown, AwsContainersProvider>[] = [
  t_ecs_capacity_audit,
  t_ecs_cluster_overview,
  t_ecs_service_health,
  t_ecs_task_definition_inventory,
  t_ecs_task_failure_triage,
  t_eks_addon_inventory,
  t_eks_cluster_status,
  t_eks_fargate_profiles,
  t_eks_nodegroup_health,
];

export const toolByName: Record<string, ToolModule<unknown, AwsContainersProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
