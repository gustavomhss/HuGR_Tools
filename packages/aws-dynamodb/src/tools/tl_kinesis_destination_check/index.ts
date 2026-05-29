import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KinesisDestinationCheckInput } from "./schema.js";
import { kinesisDestinationCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: KinesisDestinationCheckInput,
  handler: kinesisDestinationCheckHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
