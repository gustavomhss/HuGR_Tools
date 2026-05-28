import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FraudCoverageGapAnalysisInput } from "./schema.js";
import { fraudCoverageGapAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: FraudCoverageGapAnalysisInput,
  handler: fraudCoverageGapAnalysisHandler as ToolModule<unknown, StripeClient>["handler"],
};
