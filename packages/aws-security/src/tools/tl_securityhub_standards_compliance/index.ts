import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecurityHubStandardsComplianceInput } from "./schema.js";
import { securityhubStandardsComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecurityHubStandardsComplianceInput,
  handler: securityhubStandardsComplianceHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
