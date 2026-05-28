import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { XrayInsightSummaryInput } from "./schema.js";
import { xrayInsightSummaryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: XrayInsightSummaryInput,
  handler: xrayInsightSummaryHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
