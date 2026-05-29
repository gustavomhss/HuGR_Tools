import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ComputeEnvironmentStatusInput } from "./schema.js";
import { computeEnvironmentStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ComputeEnvironmentStatusInput,
  handler: computeEnvironmentStatusHandler as ToolModule<unknown, BatchProvider>["handler"],
};
