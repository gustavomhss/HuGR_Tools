import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RemediationStatusInput } from "./schema.js";
import { remediationStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: RemediationStatusInput,
  handler: remediationStatusHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
