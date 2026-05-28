import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CardProvisioningAuditInput } from "./schema.js";
import { cardProvisioningAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: CardProvisioningAuditInput,
  handler: cardProvisioningAuditHandler as ToolModule<unknown, StripeClient>["handler"],
};
