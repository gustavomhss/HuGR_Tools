import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ApiGatewayStageDriftInput } from "./schema.js";
import { apiGatewayStageDriftHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ApiGatewayStageDriftInput,
  handler: apiGatewayStageDriftHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
