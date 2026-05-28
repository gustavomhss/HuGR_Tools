import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CdnOriginShieldReviewInput } from "./schema.js";
import { cdnOriginShieldReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CdnOriginShieldReviewInput,
  handler: cdnOriginShieldReviewHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
