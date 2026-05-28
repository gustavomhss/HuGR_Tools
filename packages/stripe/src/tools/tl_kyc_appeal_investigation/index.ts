import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KycAppealInvestigationInput } from "./schema.js";
import { kycAppealInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: KycAppealInvestigationInput,
  handler: kycAppealInvestigationHandler as ToolModule<unknown, StripeClient>["handler"],
};
