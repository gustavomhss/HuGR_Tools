import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BackupComplianceCheckInput } from "./schema.js";
import { backupComplianceCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBClient> = {
  name: meta.name,
  description: meta.description,
  schema: BackupComplianceCheckInput,
  handler: backupComplianceCheckHandler as ToolModule<unknown, DynamoDBClient>["handler"],
};
