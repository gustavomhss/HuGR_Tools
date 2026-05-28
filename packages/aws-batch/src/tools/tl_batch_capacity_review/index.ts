import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BatchCapacityReviewInput } from "./schema.js";
import { batchCapacityReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchClient> = {
  name: meta.name,
  description: meta.description,
  schema: BatchCapacityReviewInput,
  handler: batchCapacityReviewHandler as ToolModule<unknown, BatchClient>["handler"],
};
