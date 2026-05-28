import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PromotionCodeVerifierInput } from "./schema.js";
import { promotionCodeVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PromotionCodeVerifierInput,
  handler: promotionCodeVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
