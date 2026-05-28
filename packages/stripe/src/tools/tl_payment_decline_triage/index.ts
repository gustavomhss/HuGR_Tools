import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PaymentDeclineTriageInput } from "./schema.js";
import { paymentDeclineTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PaymentDeclineTriageInput,
  handler: paymentDeclineTriageHandler as ToolModule<unknown, StripeClient>["handler"],
};
