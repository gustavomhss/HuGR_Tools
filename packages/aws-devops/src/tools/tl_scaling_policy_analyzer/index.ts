import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ScalingPolicyAnalyzerInput } from "./schema.js";
import { scalingPolicyAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ScalingPolicyAnalyzerInput,
  handler: scalingPolicyAnalyzerHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
