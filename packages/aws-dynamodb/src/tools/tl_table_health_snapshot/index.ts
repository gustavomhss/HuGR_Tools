import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableHealthSnapshotInput } from "./schema.js";
import { tableHealthSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TableHealthSnapshotInput,
  handler: tableHealthSnapshotHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
