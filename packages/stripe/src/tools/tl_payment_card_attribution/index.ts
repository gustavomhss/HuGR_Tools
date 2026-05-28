import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PaymentCardAttributionInput } from "./schema.js";
import { paymentCardAttributionHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PaymentCardAttributionInput,
  handler: paymentCardAttributionHandler as ToolModule<unknown, StripeClient>["handler"],
};
