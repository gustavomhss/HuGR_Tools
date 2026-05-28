import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TreasuryProvisioningCheckInput } from "./schema.js";
import { treasuryProvisioningCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TreasuryProvisioningCheckInput,
  handler: treasuryProvisioningCheckHandler as ToolModule<unknown, StripeClient>["handler"],
};
