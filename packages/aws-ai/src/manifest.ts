import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "./adapter/client.js";

import { tool as t_custom_model_inventory } from "./tools/tl_custom_model_inventory/index.js";
import { tool as t_guardrail_audit } from "./tools/tl_guardrail_audit/index.js";
import { tool as t_knowledge_base_inventory } from "./tools/tl_knowledge_base_inventory/index.js";
import { tool as t_model_catalog } from "./tools/tl_model_catalog/index.js";
import { tool as t_model_evaluation_results } from "./tools/tl_model_evaluation_results/index.js";
import { tool as t_model_invocation_logging } from "./tools/tl_model_invocation_logging/index.js";
import { tool as t_provisioned_throughput_status } from "./tools/tl_provisioned_throughput_status/index.js";

export const tools: ToolModule<unknown, AwsAiProvider>[] = [
  t_custom_model_inventory,
  t_guardrail_audit,
  t_knowledge_base_inventory,
  t_model_catalog,
  t_model_evaluation_results,
  t_model_invocation_logging,
  t_provisioned_throughput_status,
];

export const toolByName: Record<string, ToolModule<unknown, AwsAiProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
