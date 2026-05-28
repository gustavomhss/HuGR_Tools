import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AuditTrailHealthInput } from "./schema.js";
import { auditTrailHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AuditTrailHealthInput,
  handler: auditTrailHealthHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
