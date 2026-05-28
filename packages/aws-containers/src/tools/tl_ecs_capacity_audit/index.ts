import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EcsCapacityAuditInput } from "./schema.js";
import { ecsCapacityAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EcsCapacityAuditInput,
  handler: ecsCapacityAuditHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
