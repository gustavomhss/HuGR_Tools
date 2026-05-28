import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PaymentFailureTriageInput } from "./schema.js";
import { paymentFailureTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PaymentFailureTriageInput,
  handler: paymentFailureTriageHandler as ToolModule<unknown, StripeClient>["handler"],
};
