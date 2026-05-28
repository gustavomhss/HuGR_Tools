import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SepaFlowValidatorInput } from "./schema.js";
import { sepaFlowValidatorHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: SepaFlowValidatorInput,
  handler: sepaFlowValidatorHandler as ToolModule<unknown, StripeClient>["handler"],
};
