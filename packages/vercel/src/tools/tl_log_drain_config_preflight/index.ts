import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LogDrainConfigPreflightInput } from "./schema.js";
import { logDrainConfigPreflightHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: LogDrainConfigPreflightInput,
  handler: logDrainConfigPreflightHandler as ToolModule<unknown, VercelClient>["handler"],
};
