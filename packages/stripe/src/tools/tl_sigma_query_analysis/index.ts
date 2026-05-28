import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SigmaQueryAnalysisInput } from "./schema.js";
import { sigmaQueryAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: SigmaQueryAnalysisInput,
  handler: sigmaQueryAnalysisHandler as ToolModule<unknown, StripeClient>["handler"],
};
