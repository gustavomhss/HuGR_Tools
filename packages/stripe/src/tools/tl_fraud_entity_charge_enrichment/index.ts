import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FraudEntityChargeEnrichmentInput } from "./schema.js";
import { fraudEntityChargeEnrichmentHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: FraudEntityChargeEnrichmentInput,
  handler: fraudEntityChargeEnrichmentHandler as ToolModule<unknown, StripeClient>["handler"],
};
