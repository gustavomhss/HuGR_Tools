import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CdnInvalidationTrackerInput } from "./schema.js";
import { cdnInvalidationTrackerHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CdnInvalidationTrackerInput,
  handler: cdnInvalidationTrackerHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
