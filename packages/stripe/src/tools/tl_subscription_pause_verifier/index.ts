import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SubscriptionPauseVerifierInput } from "./schema.js";
import { subscriptionPauseVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: SubscriptionPauseVerifierInput,
  handler: subscriptionPauseVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
