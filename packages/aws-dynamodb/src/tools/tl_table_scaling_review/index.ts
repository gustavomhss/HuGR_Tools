import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableScalingReviewInput } from "./schema.js";
import { tableScalingReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBClient> = {
  name: meta.name,
  description: meta.description,
  schema: TableScalingReviewInput,
  handler: tableScalingReviewHandler as ToolModule<unknown, DynamoDBClient>["handler"],
};
