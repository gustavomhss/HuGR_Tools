import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TaxDisputeAuditInput } from "./schema.js";
import { taxDisputeAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TaxDisputeAuditInput,
  handler: taxDisputeAuditHandler as ToolModule<unknown, StripeClient>["handler"],
};
