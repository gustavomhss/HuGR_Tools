import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LoadBalancerHealthInput } from "./schema.js";
import { loadBalancerHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: LoadBalancerHealthInput,
  handler: loadBalancerHealthHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
