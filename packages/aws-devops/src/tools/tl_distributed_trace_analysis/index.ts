import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DistributedTraceAnalysisInput } from "./schema.js";
import { distributedTraceAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DistributedTraceAnalysisInput,
  handler: distributedTraceAnalysisHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
