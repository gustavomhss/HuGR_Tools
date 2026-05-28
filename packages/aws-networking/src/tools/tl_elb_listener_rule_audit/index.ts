import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ElbListenerRuleAuditInput } from "./schema.js";
import { elbListenerRuleAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ElbListenerRuleAuditInput,
  handler: elbListenerRuleAuditHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
