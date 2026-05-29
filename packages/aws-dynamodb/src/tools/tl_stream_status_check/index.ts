import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StreamStatusCheckInput } from "./schema.js";
import { streamStatusCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: StreamStatusCheckInput,
  handler: streamStatusCheckHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
