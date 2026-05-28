import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CanaryRollbackContextInput } from "./schema.js";
import { canaryRollbackContextHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: CanaryRollbackContextInput,
  handler: canaryRollbackContextHandler as ToolModule<unknown, VercelClient>["handler"],
};
