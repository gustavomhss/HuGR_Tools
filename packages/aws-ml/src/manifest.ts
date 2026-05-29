import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "./adapter/client.js";

import { tool as t_sagemaker_endpoint_health } from "./tools/tl_sagemaker_endpoint_health/index.js";
import { tool as t_sagemaker_feature_store } from "./tools/tl_sagemaker_feature_store/index.js";
import { tool as t_sagemaker_model_inventory } from "./tools/tl_sagemaker_model_inventory/index.js";
import { tool as t_sagemaker_notebook_audit } from "./tools/tl_sagemaker_notebook_audit/index.js";
import { tool as t_sagemaker_pipeline_status } from "./tools/tl_sagemaker_pipeline_status/index.js";
import { tool as t_sagemaker_training_jobs } from "./tools/tl_sagemaker_training_jobs/index.js";

export const tools: ToolModule<unknown, SageMakerProvider>[] = [
  t_sagemaker_endpoint_health,
  t_sagemaker_feature_store,
  t_sagemaker_model_inventory,
  t_sagemaker_notebook_audit,
  t_sagemaker_pipeline_status,
  t_sagemaker_training_jobs,
];

export const toolByName: Record<string, ToolModule<unknown, SageMakerProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
