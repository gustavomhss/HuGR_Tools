import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableSchemaInspectorInput } from "./schema.js";
import { tableSchemaInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TableSchemaInspectorInput,
  handler: tableSchemaInspectorHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
