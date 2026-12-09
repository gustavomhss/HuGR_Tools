import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { WebhookDeliveryLagVsEdgeInput } from "./schema.js";
import { webhookDeliveryLagVsEdgeHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: WebhookDeliveryLagVsEdgeInput,
  handler: webhookDeliveryLagVsEdgeHandler as ToolModule<unknown, StripeClient>["handler"],
};
