import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ContributorInsightsAuditInput } from "./schema.js";
import { contributorInsightsAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ContributorInsightsAuditInput,
  handler: contributorInsightsAuditHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
