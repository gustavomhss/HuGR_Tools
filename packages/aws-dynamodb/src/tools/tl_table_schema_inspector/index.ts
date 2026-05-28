import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableSchemaInspectorInput } from "./schema.js";
import { tableSchemaInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBClient> = {
  name: meta.name,
  description: meta.description,
  schema: TableSchemaInspectorInput,
  handler: tableSchemaInspectorHandler as ToolModule<unknown, DynamoDBClient>["handler"],
};
