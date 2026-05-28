import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DnsFailoverReadinessInput } from "./schema.js";
import { dnsFailoverReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DnsFailoverReadinessInput,
  handler: dnsFailoverReadinessHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
