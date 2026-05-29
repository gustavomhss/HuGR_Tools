import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TagComplianceCheckInput } from "./schema.js";
import { tagComplianceCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TagComplianceCheckInput,
  handler: tagComplianceCheckHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
