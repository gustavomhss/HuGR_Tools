import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PlanConfigVerifierInput } from "./schema.js";
import { planConfigVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PlanConfigVerifierInput,
  handler: planConfigVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
