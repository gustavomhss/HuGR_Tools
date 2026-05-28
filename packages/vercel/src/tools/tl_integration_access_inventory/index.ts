import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IntegrationAccessInventoryInput } from "./schema.js";
import { integrationAccessInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: IntegrationAccessInventoryInput,
  handler: integrationAccessInventoryHandler as ToolModule<unknown, VercelClient>["handler"],
};
