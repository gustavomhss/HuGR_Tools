import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PaymentLinkSetupCheckerInput } from "./schema.js";
import { paymentLinkSetupCheckerHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PaymentLinkSetupCheckerInput,
  handler: paymentLinkSetupCheckerHandler as ToolModule<unknown, StripeClient>["handler"],
};
