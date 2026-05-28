import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TrustedAdvisorChecksInput } from "./schema.js";
import { trustedAdvisorChecksHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TrustedAdvisorChecksInput,
  handler: trustedAdvisorChecksHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
