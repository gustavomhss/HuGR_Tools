import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { VpcEndpointAuditInput } from "./schema.js";
import { vpcEndpointAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: VpcEndpointAuditInput,
  handler: vpcEndpointAuditHandler as ToolModule<unknown, AwsNetworkExtProvider>["handler"],
};
