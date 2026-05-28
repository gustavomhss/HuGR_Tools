import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FirewallManagerPolicyAuditInput } from "./schema.js";
import { firewallManagerPolicyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FirewallManagerPolicyAuditInput,
  handler: firewallManagerPolicyAuditHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};
