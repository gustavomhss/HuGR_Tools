import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WebhookHealthInvestigationInput } from "./schema.js";
import { webhookHealthInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: WebhookHealthInvestigationInput,
  handler: webhookHealthInvestigationHandler as ToolModule<unknown, StripeClient>["handler"],
};
