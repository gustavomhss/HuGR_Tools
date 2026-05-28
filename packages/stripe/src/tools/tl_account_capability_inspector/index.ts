import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccountCapabilityInspectorInput } from "./schema.js";
import { accountCapabilityInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: AccountCapabilityInspectorInput,
  handler: accountCapabilityInspectorHandler as ToolModule<unknown, StripeClient>["handler"],
};
