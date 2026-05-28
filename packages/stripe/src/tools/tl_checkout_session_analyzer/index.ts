import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CheckoutSessionAnalyzerInput } from "./schema.js";
import { checkoutSessionAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: CheckoutSessionAnalyzerInput,
  handler: checkoutSessionAnalyzerHandler as ToolModule<unknown, StripeClient>["handler"],
};
