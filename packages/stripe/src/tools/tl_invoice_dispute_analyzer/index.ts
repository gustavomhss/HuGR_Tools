import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InvoiceDisputeAnalyzerInput } from "./schema.js";
import { invoiceDisputeAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: InvoiceDisputeAnalyzerInput,
  handler: invoiceDisputeAnalyzerHandler as ToolModule<unknown, StripeClient>["handler"],
};
