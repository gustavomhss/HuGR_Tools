import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ShippingRateDependencyAuditInput } from "./schema.js";
import { shippingRateDependencyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: ShippingRateDependencyAuditInput,
  handler: shippingRateDependencyAuditHandler as ToolModule<unknown, StripeClient>["handler"],
};
