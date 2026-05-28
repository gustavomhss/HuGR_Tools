import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccountCapabilityAuditInput } from "./schema.js";
import { accountCapabilityAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: AccountCapabilityAuditInput,
  handler: accountCapabilityAuditHandler as ToolModule<unknown, StripeClient>["handler"],
};
