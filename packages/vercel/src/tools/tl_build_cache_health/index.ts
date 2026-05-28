import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BuildCacheHealthInput } from "./schema.js";
import { buildCacheHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: BuildCacheHealthInput,
  handler: buildCacheHealthHandler as ToolModule<unknown, VercelClient>["handler"],
};
