import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableHealthSnapshotInput } from "./schema.js";
import { tableHealthSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBClient> = {
  name: meta.name,
  description: meta.description,
  schema: TableHealthSnapshotInput,
  handler: tableHealthSnapshotHandler as ToolModule<unknown, DynamoDBClient>["handler"],
};
