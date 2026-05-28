import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ComputeEnvironmentStatusInput } from "./schema.js";
import { computeEnvironmentStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchClient> = {
  name: meta.name,
  description: meta.description,
  schema: ComputeEnvironmentStatusInput,
  handler: computeEnvironmentStatusHandler as ToolModule<unknown, BatchClient>["handler"],
};
