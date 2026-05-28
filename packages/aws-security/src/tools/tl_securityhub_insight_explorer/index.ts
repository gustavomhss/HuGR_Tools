import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecurityHubInsightExplorerInput } from "./schema.js";
import { securityhubInsightExplorerHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecurityHubInsightExplorerInput,
  handler: securityhubInsightExplorerHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
