import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DeploymentGroupAuditInput } from "./schema.js";
import { deploymentGroupAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCicdExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DeploymentGroupAuditInput,
  handler: deploymentGroupAuditHandler as ToolModule<unknown, AwsCicdExtProvider>["handler"],
};
