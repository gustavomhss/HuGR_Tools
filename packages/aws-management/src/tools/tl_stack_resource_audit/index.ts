import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StackResourceAuditInput } from "./schema.js";
import { stackResourceAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: StackResourceAuditInput,
  handler: stackResourceAuditHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
