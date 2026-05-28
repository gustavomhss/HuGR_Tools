import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DnsZoneAuditInput } from "./schema.js";
import { dnsZoneAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DnsZoneAuditInput,
  handler: dnsZoneAuditHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
