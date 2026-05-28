import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ComplianceDashboardInput } from "./schema.js";
import { complianceDashboardHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ComplianceDashboardInput,
  handler: complianceDashboardHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
