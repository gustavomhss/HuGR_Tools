import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WafRuleEffectivenessInput } from "./schema.js";
import { wafRuleEffectivenessHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: WafRuleEffectivenessInput,
  handler: wafRuleEffectivenessHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
