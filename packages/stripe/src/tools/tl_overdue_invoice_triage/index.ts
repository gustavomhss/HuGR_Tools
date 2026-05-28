import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OverdueInvoiceTriageInput } from "./schema.js";
import { overdueInvoiceTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: OverdueInvoiceTriageInput,
  handler: overdueInvoiceTriageHandler as ToolModule<unknown, StripeClient>["handler"],
};
