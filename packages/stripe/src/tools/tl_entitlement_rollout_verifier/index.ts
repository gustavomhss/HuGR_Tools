import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EntitlementRolloutVerifierInput } from "./schema.js";
import { entitlementRolloutVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: EntitlementRolloutVerifierInput,
  handler: entitlementRolloutVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
