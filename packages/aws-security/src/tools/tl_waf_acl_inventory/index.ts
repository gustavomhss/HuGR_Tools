import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WafAclInventoryInput } from "./schema.js";
import { wafAclInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: WafAclInventoryInput,
  handler: wafAclInventoryHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
