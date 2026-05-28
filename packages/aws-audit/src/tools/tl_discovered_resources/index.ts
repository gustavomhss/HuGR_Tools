import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DiscoveredResourcesInput } from "./schema.js";
import { discoveredResourcesHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DiscoveredResourcesInput,
  handler: discoveredResourcesHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
