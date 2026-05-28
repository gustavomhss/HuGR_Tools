import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConfigRuleRemediationInput } from "./schema.js";
import { configRuleRemediationHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ConfigRuleRemediationInput,
  handler: configRuleRemediationHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
