import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TargetGroupDrainInput } from "./schema.js";
import { targetGroupDrainHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TargetGroupDrainInput,
  handler: targetGroupDrainHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
