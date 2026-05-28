import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { JurisdictionComplianceAssessmentInput } from "./schema.js";
import { jurisdictionComplianceAssessmentHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: JurisdictionComplianceAssessmentInput,
  handler: jurisdictionComplianceAssessmentHandler as ToolModule<unknown, StripeClient>["handler"],
};
