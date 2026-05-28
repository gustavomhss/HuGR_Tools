import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecurityEventInvestigationInput } from "./schema.js";
import { securityEventInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecurityEventInvestigationInput,
  handler: securityEventInvestigationHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
