import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GlobalTableTopologyInput } from "./schema.js";
import { globalTableTopologyHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBClient> = {
  name: meta.name,
  description: meta.description,
  schema: GlobalTableTopologyInput,
  handler: globalTableTopologyHandler as ToolModule<unknown, DynamoDBClient>["handler"],
};
