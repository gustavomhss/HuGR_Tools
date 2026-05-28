import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CdnDistributionReviewInput } from "./schema.js";
import { cdnDistributionReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CdnDistributionReviewInput,
  handler: cdnDistributionReviewHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
