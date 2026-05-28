import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AuthorizationPatternAnalysisInput } from "./schema.js";
import { authorizationPatternAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: AuthorizationPatternAnalysisInput,
  handler: authorizationPatternAnalysisHandler as ToolModule<unknown, StripeClient>["handler"],
};
