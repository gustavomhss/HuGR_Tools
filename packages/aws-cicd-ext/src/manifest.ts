import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "./adapter/client.js";

import { tool as t_artifact_domain_audit } from "./tools/tl_artifact_domain_audit/index.js";
import { tool as t_deployment_group_audit } from "./tools/tl_deployment_group_audit/index.js";
import { tool as t_deployment_health } from "./tools/tl_deployment_health/index.js";
import { tool as t_proton_environment_status } from "./tools/tl_proton_environment_status/index.js";
import { tool as t_proton_service_inventory } from "./tools/tl_proton_service_inventory/index.js";
import { tool as t_repository_inventory } from "./tools/tl_repository_inventory/index.js";

export const tools: ToolModule<unknown, AwsCicdExtProvider>[] = [
  t_artifact_domain_audit,
  t_deployment_group_audit,
  t_deployment_health,
  t_proton_environment_status,
  t_proton_service_inventory,
  t_repository_inventory,
];

export const toolByName: Record<string, ToolModule<unknown, AwsCicdExtProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
