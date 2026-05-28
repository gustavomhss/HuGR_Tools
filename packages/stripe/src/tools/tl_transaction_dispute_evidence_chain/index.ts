import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TransactionDisputeEvidenceChainInput } from "./schema.js";
import { transactionDisputeEvidenceChainHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TransactionDisputeEvidenceChainInput,
  handler: transactionDisputeEvidenceChainHandler as ToolModule<unknown, StripeClient>["handler"],
};
