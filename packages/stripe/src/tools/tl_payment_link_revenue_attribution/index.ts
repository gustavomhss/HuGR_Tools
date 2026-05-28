import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PaymentLinkRevenueAttributionInput } from "./schema.js";
import { paymentLinkRevenueAttributionHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PaymentLinkRevenueAttributionInput,
  handler: paymentLinkRevenueAttributionHandler as ToolModule<unknown, StripeClient>["handler"],
};
