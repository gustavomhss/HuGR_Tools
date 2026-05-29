import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TableScalingReviewInput } from "./schema.js";
import { tableScalingReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TableScalingReviewInput,
  handler: tableScalingReviewHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
