import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ApiGatewayUsageAnalysisInput } from "./schema.js";
import { apiGatewayUsageAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ApiGatewayUsageAnalysisInput,
  handler: apiGatewayUsageAnalysisHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
