import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AutoscalingCapacityReviewInput } from "./schema.js";
import { autoscalingCapacityReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AutoscalingCapacityReviewInput,
  handler: autoscalingCapacityReviewHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
