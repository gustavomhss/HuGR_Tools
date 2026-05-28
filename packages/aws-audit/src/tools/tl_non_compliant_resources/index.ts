import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { NonCompliantResourcesInput } from "./schema.js";
import { nonCompliantResourcesHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: NonCompliantResourcesInput,
  handler: nonCompliantResourcesHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};
