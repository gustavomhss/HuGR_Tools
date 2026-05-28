import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CrossServiceEndpointMapInput } from "./schema.js";
import { crossServiceEndpointMapHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CrossServiceEndpointMapInput,
  handler: crossServiceEndpointMapHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
