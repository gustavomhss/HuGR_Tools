import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FailedJobTriageInput } from "./schema.js";
import { failedJobTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchClient> = {
  name: meta.name,
  description: meta.description,
  schema: FailedJobTriageInput,
  handler: failedJobTriageHandler as ToolModule<unknown, BatchClient>["handler"],
};
