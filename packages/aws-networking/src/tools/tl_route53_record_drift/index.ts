import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { Route53RecordDriftInput } from "./schema.js";
import { route53RecordDriftHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: Route53RecordDriftInput,
  handler: route53RecordDriftHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
