import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WafIpSetInspectorInput } from "./schema.js";
import { wafIpSetInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: WafIpSetInspectorInput,
  handler: wafIpSetInspectorHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
