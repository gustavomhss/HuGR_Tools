import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ApiGatewayInventoryInput } from "./schema.js";
import { apiGatewayInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ApiGatewayInventoryInput,
  handler: apiGatewayInventoryHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
