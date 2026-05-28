import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LogDrainHealthCheckInput } from "./schema.js";
import { logDrainHealthCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: LogDrainHealthCheckInput,
  handler: logDrainHealthCheckHandler as ToolModule<unknown, VercelClient>["handler"],
};
