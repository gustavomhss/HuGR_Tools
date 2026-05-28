import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableListOverviewInput } from "./schema.js";
import { tableListOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBClient> = {
  name: meta.name,
  description: meta.description,
  schema: TableListOverviewInput,
  handler: tableListOverviewHandler as ToolModule<unknown, DynamoDBClient>["handler"],
};
