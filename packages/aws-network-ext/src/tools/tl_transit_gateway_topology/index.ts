import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TransitGatewayTopologyInput } from "./schema.js";
import { transitGatewayTopologyHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TransitGatewayTopologyInput,
  handler: transitGatewayTopologyHandler as ToolModule<unknown, AwsNetworkExtProvider>["handler"],
};
