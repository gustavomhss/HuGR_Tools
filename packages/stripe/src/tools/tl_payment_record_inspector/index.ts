import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PaymentRecordInspectorInput } from "./schema.js";
import { paymentRecordInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PaymentRecordInspectorInput,
  handler: paymentRecordInspectorHandler as ToolModule<unknown, StripeClient>["handler"],
};
