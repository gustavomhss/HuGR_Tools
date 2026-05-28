import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConfigRuleDetailInput } from "./schema.js";
import { configRuleDetailHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ConfigRuleDetailInput,
  handler: configRuleDetailHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
