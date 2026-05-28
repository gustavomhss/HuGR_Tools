import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TtlConfigurationAuditInput } from "./schema.js";
import { ttlConfigurationAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBClient> = {
  name: meta.name,
  description: meta.description,
  schema: TtlConfigurationAuditInput,
  handler: ttlConfigurationAuditHandler as ToolModule<unknown, DynamoDBClient>["handler"],
};
