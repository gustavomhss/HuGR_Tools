import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BatchCapacityReviewInput } from "./schema.js";
import { batchCapacityReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: BatchCapacityReviewInput,
  handler: batchCapacityReviewHandler as ToolModule<unknown, BatchProvider>["handler"],
};
