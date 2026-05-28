import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ResourceComplianceLookupInput } from "./schema.js";
import { resourceComplianceLookupHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ResourceComplianceLookupInput,
  handler: resourceComplianceLookupHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
