import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PriceMigrationVerifierInput } from "./schema.js";
import { priceMigrationVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PriceMigrationVerifierInput,
  handler: priceMigrationVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
