import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DnsHealthCheckStatusInput } from "./schema.js";
import { dnsHealthCheckStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DnsHealthCheckStatusInput,
  handler: dnsHealthCheckStatusHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
