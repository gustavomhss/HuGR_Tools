import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { JobQueueHealthInput } from "./schema.js";
import { jobQueueHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: JobQueueHealthInput,
  handler: jobQueueHealthHandler as ToolModule<unknown, BatchProvider>["handler"],
};
