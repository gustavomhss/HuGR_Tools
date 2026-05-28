import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TrustedAdvisorRecommendationsInput } from "./schema.js";
import { trustedAdvisorRecommendationsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TrustedAdvisorRecommendationsInput,
  handler: trustedAdvisorRecommendationsHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
