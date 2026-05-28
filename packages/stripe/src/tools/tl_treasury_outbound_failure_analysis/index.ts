import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TreasuryOutboundFailureAnalysisInput } from "./schema.js";
import { treasuryOutboundFailureAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TreasuryOutboundFailureAnalysisInput,
  handler: treasuryOutboundFailureAnalysisHandler as ToolModule<unknown, StripeClient>["handler"],
};
