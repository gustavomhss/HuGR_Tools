import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FailedPaymentRecoveryInput } from "./schema.js";
import { failedPaymentRecoveryHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: FailedPaymentRecoveryInput,
  handler: failedPaymentRecoveryHandler as ToolModule<unknown, StripeClient>["handler"],
};
